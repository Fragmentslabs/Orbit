import os from 'node:os'
import { randomUUID } from 'node:crypto'
import type { RuntimeUsageReading, RuntimeUsageWindow } from '@shared/agent-runtimes'
import { readJsonLines, writeJsonLine } from '../../cli/jsonl'
import { killTree, spawnAgent } from '../../util/child-process'
import type { CliInfo } from '../../types'

/**
 * What Claude Code says about the plan, without running a turn. A process is started with no tools and
 * no saved session, and two control requests are sent on its input: `get_usage` (the five-hour and the
 * weekly windows, and the plan) and `get_context_usage` (the context window of the model). Neither
 * calls the model, so neither spends any of the person's usage.
 */

const TIMEOUT_MS = 12_000

type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Sends the requests, waits for every answer, ends the process. Answers by request id; a missing one is absent. */
async function ask(cli: CliInfo, env: NodeJS.ProcessEnv, model: string, subtypes: string[]): Promise<Map<string, Json>> {
  const child = spawnAgent(
    cli.path,
    [
      '--print', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--model', model, '--tools', '', '--no-session-persistence', '--setting-sources', '', '--strict-mcp-config',
    ],
    { cwd: os.tmpdir(), env },
  )
  const ids = new Map<string, string>()
  const answers = new Map<string, Json>()
  const timer = setTimeout(() => killTree(child), TIMEOUT_MS)
  timer.unref?.()
  child.on('error', () => undefined)
  try {
    writeJsonLine(child.stdin!, { type: 'control_request', request_id: randomUUID(), request: { subtype: 'initialize' } })
    for (const subtype of subtypes) {
      const id = randomUUID()
      ids.set(id, subtype)
      writeJsonLine(child.stdin!, { type: 'control_request', request_id: id, request: { subtype } })
    }
    for await (const message of readJsonLines(child.stdout!)) {
      if (!isRecord(message) || message.type !== 'control_response' || !isRecord(message.response)) continue
      const subtype = ids.get(String(message.response.request_id ?? ''))
      if (subtype && message.response.subtype === 'success' && isRecord(message.response.response)) {
        answers.set(subtype, message.response.response)
      }
      if (answers.size === ids.size) break
    }
  } catch {
    // The process ended early: what was answered stands.
  } finally {
    clearTimeout(timer)
    killTree(child)
  }
  return answers
}

function windowsOf(limits: unknown): RuntimeUsageWindow[] {
  if (!isRecord(limits)) return []
  const windows: RuntimeUsageWindow[] = []
  for (const [id, value] of Object.entries(limits)) {
    if (!isRecord(value) || typeof value.utilization !== 'number') continue
    const resetsAt = typeof value.resets_at === 'string' ? Date.parse(value.resets_at) : Number.NaN
    windows.push({
      id,
      // `get_usage` already says a percent (8 is 8%).
      usedPercent: Math.round(value.utilization * 10) / 10,
      ...(Number.isFinite(resetsAt) ? { resetsAt } : {}),
    })
  }
  return windows
}

/** The plan limits and the context window of each model, or null when the CLI cannot say. */
export async function readClaudeUsage(cli: CliInfo, env: NodeJS.ProcessEnv, models: string[]): Promise<RuntimeUsageReading | null> {
  const [first, ...others] = models
  if (!first) return null
  const [main, ...rest] = await Promise.all([
    ask(cli, env, first, ['get_usage', 'get_context_usage']),
    ...others.map((model) => ask(cli, env, model, ['get_context_usage'])),
  ])
  const usage = main.get('get_usage')
  const windows = usage?.rate_limits_available === true ? windowsOf(usage.rate_limits) : []
  const contextWindows: Record<string, number> = {}
  ;[main, ...rest].forEach((answers, index) => {
    const max = answers.get('get_context_usage')?.maxTokens
    if (typeof max === 'number' && max > 0) contextWindows[models[index]] = max
  })
  if (windows.length === 0 && Object.keys(contextWindows).length === 0) return null
  return {
    windows,
    contextWindows,
    ...(typeof usage?.subscription_type === 'string' ? { plan: usage.subscription_type } : {}),
  }
}
