import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { BatteryReport } from './summary'

const desktop = resolve(__dirname, '../../../../../apps/desktop')
const tsxAvailable = spawnSync('npx --no-install tsx --version', { cwd: desktop, shell: true }).status === 0

function cli(args: string): { status: number | null; stdout: string } {
  const run = spawnSync(`npx --no-install tsx scripts/voice-battery.mts ${args}`, { cwd: desktop, shell: true, encoding: 'utf8' })
  return { status: run.status, stdout: run.stdout }
}

describe.skipIf(!tsxAvailable)('voice-battery CLI', () => {
  it('writes synthetic clips, replays them from disk and writes a passing report', () => {
    const dir = mkdtempSync(join(tmpdir(), 'voice-battery-'))
    try {
      expect(cli(`--write-synthetic "${dir}"`).status).toBe(0)
      const run = cli(`--clips "${dir}"`)
      expect(run.status).toBe(0)
      const report = JSON.parse(readFileSync(join(dir, 'battery-report.json'), 'utf8')) as BatteryReport
      expect(report.summary.failed).toBe(0)
      expect(report.summary.clips).toBeGreaterThanOrEqual(7)
      expect(run.stdout).toContain('| clip |')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 120_000)
})
