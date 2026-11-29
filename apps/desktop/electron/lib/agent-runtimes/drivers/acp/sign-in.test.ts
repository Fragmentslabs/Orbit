import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { commandSignIn } from './sign-in'

/** A stand-in for `antigravity acp --login`: it asks for a code on its input and ends 0 only for the right one. */
async function loginProgram(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'orbit-login-'))
  const file = path.join(dir, 'login.mjs')
  await writeFile(
    file,
    `#!/usr/bin/env node
import readline from 'node:readline'
console.log('Then paste the authorization code, and press Enter:')
readline.createInterface({ input: process.stdin }).on('line', (line) => process.exit(line === 'good-code' ? 0 : 3))
`,
  )
  await chmod(file, 0o755)
  return file
}

describe('commandSignIn with a pasted code', () => {
  it('sends the code as one line to the CLI and finishes when the CLI accepts it', async () => {
    const handle = commandSignIn({ path: await loginProgram(), version: '1' }, [], { ...process.env }, os.tmpdir())
    handle.submitCode?.('  good-code\r\n')
    await expect(handle.done).resolves.toBeUndefined()
  })

  it('fails when the CLI refuses the code', async () => {
    const handle = commandSignIn({ path: await loginProgram(), version: '1' }, [], { ...process.env }, os.tmpdir())
    handle.submitCode?.('wrong')
    await expect(handle.done).rejects.toThrow()
  })

  it('stops with the person\'s cancel and says so', async () => {
    const handle = commandSignIn({ path: await loginProgram(), version: '1' }, [], { ...process.env }, os.tmpdir())
    handle.cancel()
    await expect(handle.done).rejects.toThrow(/cancel/u)
  })
})

describe('commandSignIn prompts', () => {
  it('hands the parsed prompt to the listener once, as the CLI prints it', async () => {
    const { mkdtemp, writeFile, chmod } = await import('node:fs/promises')
    const dir = await mkdtemp(path.join(os.tmpdir(), 'orbit-prompt-'))
    const file = path.join(dir, 'login.mjs')
    await writeFile(file, `#!/usr/bin/env node\nconsole.log('Confirm this code:')\nconsole.log('ABCD-1234')\nsetTimeout(() => process.exit(0), 200)\n`)
    await chmod(file, 0o755)
    const seen: unknown[] = []
    const handle = commandSignIn(
      { path: file, version: '1' },
      [],
      { ...process.env },
      os.tmpdir(),
      (out) => (/ABCD-1234/u.test(out) ? { code: 'ABCD-1234' } : null),
      (prompt) => seen.push(prompt),
    )
    await handle.done
    expect(seen).toEqual([{ code: 'ABCD-1234' }])
  })
})
