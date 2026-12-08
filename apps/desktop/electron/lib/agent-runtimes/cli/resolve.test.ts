import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { compareVersions, firstSemver, resolveCli } from './resolve'

async function fakeCli(dir: string, name: string, output: string): Promise<string> {
  const file = path.join(dir, name)
  await writeFile(file, `#!/bin/sh\necho "${output}"\n`)
  await chmod(file, 0o755)
  return file
}

describe('versions', () => {
  it('finds the version in what a CLI prints, with or without a "v"', () => {
    expect(firstSemver('1.19.0')).toBe('1.19.0')
    // OpenCode 2 prints this; a `\b` regex misses the number after the "v".
    expect(firstSemver('opencode v2.0.28')).toBe('2.0.28')
    expect(firstSemver('2.1.317 (Claude Code)')).toBe('2.1.317')
    expect(firstSemver('no number here')).toBeNull()
  })

  it('compares versions by number, not by text', () => {
    expect(compareVersions('2.0.28', '2.0.4')).toBe(1)
    expect(compareVersions('1.19.0', '2.0.0')).toBe(-1)
    expect(compareVersions('2.1.317', '2.1.317')).toBe(0)
  })
})

describe('resolveCli', () => {
  it('passes over an old install while a newer one exists, whatever their order', async () => {
    const old = await mkdtemp(path.join(os.tmpdir(), 'orbit-old-'))
    const fresh = await mkdtemp(path.join(os.tmpdir(), 'orbit-new-'))
    await fakeCli(old, 'mycli', 'mycli 1.19.0')
    const newer = await fakeCli(fresh, 'mycli', 'mycli v2.0.28')
    const found = await resolveCli({ names: ['mycli'], pathEnv: [old, fresh].join(path.delimiter), minVersion: '2.0.0' })
    expect(found).toEqual({ path: newer, version: '2.0.28' })
  })

  it('returns the newest install when none is new enough, so the caller can say "update"', async () => {
    const a = await mkdtemp(path.join(os.tmpdir(), 'orbit-a-'))
    const b = await mkdtemp(path.join(os.tmpdir(), 'orbit-b-'))
    await fakeCli(a, 'mycli', '1.2.0')
    const better = await fakeCli(b, 'mycli', '1.9.0')
    const found = await resolveCli({ names: ['mycli'], pathEnv: [a, b].join(path.delimiter), minVersion: '2.0.0' })
    expect(found).toEqual({ path: better, version: '1.9.0' })
  })

  it('returns null when the CLI is not installed', async () => {
    const empty = await mkdtemp(path.join(os.tmpdir(), 'orbit-empty-'))
    expect(await resolveCli({ names: ['mycli'], pathEnv: empty })).toBeNull()
  })

  it('looks in PATH before the usual install folders', async () => {
    const onPath = await mkdtemp(path.join(os.tmpdir(), 'orbit-path-'))
    const usual = await mkdtemp(path.join(os.tmpdir(), 'orbit-usual-'))
    const first = await fakeCli(onPath, 'mycli', '3.0.0')
    const second = await fakeCli(usual, 'mycli', '4.0.0')
    const found = await resolveCli({ names: ['mycli'], pathEnv: onPath, candidates: [second] })
    expect(found?.path).toBe(first)
  })
})
