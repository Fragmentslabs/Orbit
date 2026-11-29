import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, realpath } from 'node:fs/promises'
import path from 'node:path'
import type { CliInfo } from '../types'

/**
 * Finds an agent CLI on this computer. The CLI is the person's own install:
 * Orbit never downloads, patches or updates it here.
 */

export interface ResolveOptions {
  /** Executable names to look for, in order (`claude`, `claude.exe`). */
  names: string[]
  /** Absolute paths tried before PATH (a path the person set, a known install folder). */
  candidates?: string[]
  /** The PATH to search; the user's full login PATH in the app. */
  pathEnv?: string
  /** Reads the version from the CLI's output. Default: the first x.y.z in it. */
  parseVersion?: (output: string) => string | null
  versionArgs?: string[]
  /** For a CLI with no version flag: reads the version some other way (the package it came in). */
  readVersion?: (file: string) => Promise<string | null>
  /** Installs older than this are passed over while a newer one exists. */
  minVersion?: string
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Every executable of the CLI on this computer, the person's PATH first (the one they
 * run in a terminal), then the usual install folders. The same file is listed once.
 */
export async function findExecutables(options: ResolveOptions): Promise<string[]> {
  const dirs = (options.pathEnv ?? process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
  const wanted = [
    ...dirs.flatMap((dir) => options.names.map((name) => path.join(dir, name))),
    ...(options.candidates ?? []).filter((candidate) => path.isAbsolute(candidate)),
  ]
  const found: string[] = []
  const seen = new Set<string>()
  for (const file of wanted) {
    if (!(await isExecutable(file))) continue
    const real = await realpath(file).catch(() => file)
    if (seen.has(real)) continue
    seen.add(real)
    found.push(file)
  }
  return found
}

export async function findExecutable(options: ResolveOptions): Promise<string | null> {
  return (await findExecutables(options))[0] ?? null
}

export function firstSemver(output: string): string | null {
  // `opencode v2.0.28`: a `v` before the number is not a word boundary.
  return /(?<![\d.])(\d+\.\d+\.\d+)(?![\d.]*\d)/.exec(output)?.[1] ?? null
}

function runForOutput(file: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { env, timeout: 15_000, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(error)
      else resolve(`${stdout}\n${stderr}`)
    })
  })
}

/**
 * The CLI to run. Several installs can exist (a Homebrew copy and an npm one): the first
 * that is at least `minVersion` wins. With none new enough, the newest one is returned,
 * so the caller can say "update" with its version instead of "not installed".
 */
export async function resolveCli(options: ResolveOptions, env: NodeJS.ProcessEnv = process.env): Promise<CliInfo | null> {
  let newest: CliInfo | null = null
  for (const file of await findExecutables(options)) {
    let version: string | null = null
    try {
      if (options.readVersion) version = await options.readVersion(file)
      else version = (options.parseVersion ?? firstSemver)(await runForOutput(file, options.versionArgs ?? ['--version'], env))
    } catch {
      continue
    }
    if (!version) continue
    const info = { path: file, version }
    if (!options.minVersion || compareVersions(version, options.minVersion) >= 0) return info
    if (!newest || compareVersions(version, newest.version) > 0) newest = info
  }
  return newest
}

/** -1, 0 or 1. Only the numeric x.y.z part counts. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff < 0 ? -1 : 1
  }
  return 0
}
