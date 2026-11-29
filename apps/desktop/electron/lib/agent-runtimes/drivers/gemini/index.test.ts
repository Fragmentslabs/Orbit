import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { antigravityInstallCommand, readAntigravityVersion } from './index'

async function program(output: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'orbit-agy-'))
  const file = path.join(dir, 'antigravity')
  await writeFile(file, `#!/bin/sh\nprintf '%s' '${output}'\n`)
  await chmod(file, 0o755)
  return file
}

describe('readAntigravityVersion', () => {
  it('takes the CLI, whose --version is a bare number', async () => {
    expect(await readAntigravityVersion(await program('1.5.19\n'))).toBe('1.5.19')
  })

  it('refuses the editor command of the same name, whose --version has three lines', async () => {
    expect(await readAntigravityVersion(await program('1.113.0\nabc123def\narm64\n'))).toBeNull()
  })

  it('refuses a program that fails', async () => {
    expect(await readAntigravityVersion('/nonexistent/antigravity')).toBeNull()
  })
})

describe('antigravityInstallCommand', () => {
  it('names the release file of the system and installs it where Orbit looks', () => {
    const mac = antigravityInstallCommand('darwin', 'arm64')
    expect(mac).toContain('agy_cli_mac_arm64.tar.gz')
    expect(mac).toContain('~/.local/bin')
    expect(antigravityInstallCommand('linux', 'x64')).toContain('agy_cli_linux_x64.tar.gz')
    expect(antigravityInstallCommand('win32', 'x64')).toContain('agy_cli_windows_x64.zip')
  })

  it('gives no command for a system that has no release file', () => {
    expect(antigravityInstallCommand('freebsd', 'x64')).toBeUndefined()
    expect(antigravityInstallCommand('darwin', 'ia32')).toBeUndefined()
  })
})
