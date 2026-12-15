import type { ToolSet } from 'ai'
import type { TaskOutcome, TaskSpec } from '../domain/task'
import { canRunInBackground } from '../domain/task'
import type { RunContext, TaskRunner } from '../ports/runner'

/** Turns whatever a tool returned into the text the agent reads. */
export function describeToolResult(result: unknown): string {
  if (typeof result === 'string') return result
  if (result && typeof result === 'object') {
    const record = result as Record<string, unknown>
    const parts: string[] = []
    if (typeof record.message === 'string') parts.push(record.message)
    // Pictures and audio were stored by the tool itself; the agent only needs where they are.
    for (const key of ['images', 'media']) {
      const items = record[key]
      if (Array.isArray(items)) {
        const urls = items.map((item) => (item as { mediaUrl?: string }).mediaUrl).filter((u): u is string => typeof u === 'string')
        if (urls.length > 0) parts.push(`${key}: ${urls.join(', ')}`)
      }
    }
    for (const key of ['audioUrl', 'videoUrl', 'mediaUrl', 'url', 'path', 'file']) {
      if (typeof record[key] === 'string') parts.push(`${key}: ${record[key]}`)
    }
    if (parts.length > 0) return parts.join('\n')
  }
  try {
    return JSON.stringify(result) ?? String(result)
  } catch {
    return String(result)
  }
}

/** A tool that says "Error: …" in its result failed, even though it did not throw. */
function looksFailed(result: unknown): boolean {
  return typeof result === 'string' && /^\s*error\b/i.test(result)
}

/**
 * Calls any tool of the conversation through the tool's own `execute` — the executor Orbit already
 * uses — so nothing needs code of its own to run here. The tools come from a getter: they are the
 * set the turn was given, resolved when the task starts.
 */
export class ToolRunner implements TaskRunner<'tool'> {
  readonly kind = 'tool' as const

  constructor(private readonly toolsFor: (sessionId: string) => ToolSet | undefined) {}

  async run(spec: Extract<TaskSpec, { kind: 'tool' }>, { signal, sessionId }: RunContext): Promise<TaskOutcome> {
    if (!canRunInBackground(spec.tool)) {
      return { ok: false, text: `"${spec.tool}" is tied to the turn and cannot run in the background. Call it directly.` }
    }
    const tools = this.toolsFor(sessionId)
    const definition = tools?.[spec.tool]
    if (!definition || typeof definition.execute !== 'function') return { ok: false, text: `Unknown tool: ${spec.tool}.` }
    const result = await (definition.execute as (input: unknown, options: unknown) => Promise<unknown>)(spec.input, {
      toolCallId: `background-${Date.now().toString(36)}`,
      messages: [],
      abortSignal: signal,
    })
    return { ok: !looksFailed(result), text: describeToolResult(result) }
  }
}
