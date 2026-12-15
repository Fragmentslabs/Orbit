import type { ToolSet } from 'ai'
import type { SendMessageInput } from '@shared/chat'
import { getBackgroundService } from '../background'
import { toTaskOutcome } from '../background/adapters/tool-runner'
import { BACKGROUND_AFTER_MS, canRunInBackground } from '../background/domain/task'
import { rememberTools } from '../background/tool-registry'

/**
 * The time limit: a tool call that runs past `afterMs` is not interrupted — it moves to the
 * background on its own, and the result it hands the model says so, with the task id. When it ends,
 * the model is woken up with the outcome. The system decides, not the model; the model can still
 * ask for it up front with `background_run`.
 *
 * Which tools stay out (they are tied to the turn) is `FOREGROUND_ONLY_TOOLS` in the domain.
 */

type ExecOptions = {
  abortSignal?: AbortSignal
  /**
   * Option handed to the tool: it registers a listener that runs when the call leaves the
   * turn for the background — so a tool with a time ceiling of its own can push it out.
   */
  onAdopted?: (listener: () => void) => void
  [key: string]: unknown
}

const TITLE_ARGS = ['title', 'description', 'alt', 'prompt', 'name', 'command', 'code'] as const

function titleOf(tool: string, args: unknown): string {
  const record = (args ?? {}) as Record<string, unknown>
  for (const key of TITLE_ARGS) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return `${tool}: ${value.trim().replace(/\s+/g, ' ').slice(0, 70)}`
  }
  return tool
}

/** Whether a turn may hand its slow calls to the background. */
export function mayAutoBackground(input: SendMessageInput): boolean {
  // An orchestra worker, a routine run and a plan have their own end: a wake would arrive after it.
  return input.orchestrationRole !== 'worker' && !input.routineContext && !input.options.plan
}

export function withAutoBackground(tools: ToolSet, input: SendMessageInput, afterMs: number = BACKGROUND_AFTER_MS): ToolSet {
  // What a task runs: the tools as they stand now, before this wrapper.
  rememberTools(input.sessionId, { ...tools })
  if (!mayAutoBackground(input) || afterMs <= 0) return tools

  const out: ToolSet = { ...tools }
  for (const [name, definition] of Object.entries(tools)) {
    if (typeof definition.execute !== 'function' || !canRunInBackground(name)) continue
    const original = definition.execute as unknown as (args: unknown, options: ExecOptions) => Promise<unknown>
    out[name] = {
      ...definition,
      execute: async (args: unknown, options: ExecOptions) => {
        const own = new AbortController()
        let detached = false
        const adoptedListeners: Array<() => void> = []
        const onAdopted = (listener: () => void) => {
          if (detached) listener()
          else adoptedListeners.push(listener)
        }
        options?.abortSignal?.addEventListener('abort', () => !detached && own.abort(), { once: true })
        const settled = original(args, { ...options, abortSignal: own.signal, onAdopted }).then(
          (value) => ({ value, failed: false as const }),
          (error: unknown) => ({ error, failed: true as const }),
        )
        let timer: ReturnType<typeof setTimeout> | undefined
        const late = new Promise<'late'>((resolve) => {
          timer = setTimeout(() => resolve('late'), afterMs)
        })
        const winner = await Promise.race([settled, late])
        clearTimeout(timer)
        if (winner !== 'late') {
          if (winner.failed) throw winner.error
          return winner.value
        }
        detached = true
        for (const listener of adoptedListeners) listener()
        const title = titleOf(name, args)
        const info = getBackgroundService().adopt(
          { sessionId: input.sessionId, title, label: name },
          settled.then((r) => {
            if (r.failed) return { ok: false, text: r.error instanceof Error ? r.error.message : String(r.error) }
            return toTaskOutcome(r.value)
          }),
          () => own.abort(),
          input,
        )
        return `This call is taking longer than ${Math.round(afterMs / 1000)}s, so it keeps running in the BACKGROUND (task id ${info.id}, "${title}") and was not interrupted. The user sees it running in the chat. You will be woken up with its result when it ends: do not wait, poll or call it again. End this turn by telling the user, in one short sentence, that it is still running.`
      },
    } as unknown as ToolSet[string]
  }
  return out
}
