import fsp from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { createLinuxDriver } from './linux'
import type { PersistentRunner } from '../runner'

/** The Linux driver with a fake runner: what goes to the host and how the answer returns to the contract. */
function fakeRunner(replies: Record<string, (args: unknown) => unknown>) {
  const calls: { op: string; args: unknown }[] = []
  const run = (async (op: string, args: unknown) => {
    calls.push({ op, args })
    const reply = replies[op]
    if (!reply) throw new Error(`unexpected op ${op}`)
    return reply(args)
  }) as unknown as PersistentRunner
  run.dispose = () => undefined
  run.alive = () => true
  return { run, calls }
}

describe('createLinuxDriver', () => {
  it('declares linux and only accessibility in directed mode', () => {
    const driver = createLinuxDriver(fakeRunner({}).run)
    expect(driver.platform).toBe('linux')
    expect(driver.capabilities()).toEqual({ directedPointer: true, dragNeedsGlobal: true, accessibilityTree: true, messageMouse: false })
  })

  it('perms returns the host notes; requestScreen needs no dialog', async () => {
    const { run } = fakeRunner({ perms: () => ({ accessibility: true, notes: ['Wayland'] }) })
    const driver = createLinuxDriver(run)
    expect(await driver.perms()).toEqual({ accessibility: true, notes: ['Wayland'] })
    expect(await driver.requestScreen()).toEqual({ before: true, granted: true })
  })

  it('act sends the op as operation and the rest as arguments', async () => {
    const { run, calls } = fakeRunner({ element: () => ({ done: 'press', action: 'AXPress' }) })
    const driver = createLinuxDriver(run)
    const r = await driver.act({ op: 'element', pid: 5, window: { id: 1, frame: [0, 0, 1, 1], title: null }, path: [0], ref: 'r:1:3', kind: 'press' })
    expect(r.done).toBe('press')
    expect(calls[0]).toMatchObject({ op: 'element', args: { pid: 5, ref: 'r:1:3', kind: 'press' } })
  })

  it('capture reads the PNG the host wrote and deletes it', async () => {
    let written = ''
    const { run } = fakeRunner({
      capture: async (args) => {
        written = (args as { file: string }).file
        await fsp.writeFile(written, Buffer.from([0x89, 0x50]))
        return { file: written, width: 1, height: 1, method: 'xwindow' }
      },
    })
    const png = await createLinuxDriver(run).capture(42)
    expect([...png]).toEqual([0x89, 0x50])
    await expect(fsp.stat(written)).rejects.toThrow()
  })

  it('restore gives the accessibility flag back without failing the turn', async () => {
    const { run, calls } = fakeRunner({ restore: () => { throw new Error('boom') } })
    await expect(createLinuxDriver(run).restore([1])).resolves.toBeUndefined()
    expect(calls[0].op).toBe('restore')
  })
})
