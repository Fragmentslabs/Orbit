import { AsyncLocalStorage } from 'node:async_hooks'
import type { ToolSet } from 'ai'

/**
 * What a runtime turn needs from `runChat` that does not fit in the AI SDK call.
 *
 * A runtime model gets no `tools` (the SDK would refuse the calls that the CLI
 * ran itself, see the plan's phase 0 notes). The tools of the turn, their
 * approval and the folders go to the MCP bridge through this scope, opened by
 * the chat turn around `streamText` — the same pattern as `provider-session.ts`.
 */

export type ApprovalVerdict = 'approved' | { type: 'denied'; reason?: string }

export type ApproveToolCall = (args: {
  toolCall: { toolCallId: string; toolName: string; input: unknown }
}) => Promise<ApprovalVerdict | string | { type: string; reason?: string }>

export interface RuntimeTurnContext {
  sessionId: string
  /** The tools Orbit offers in this turn (the same ToolSet an API model gets). */
  tools: ToolSet
  /** The names the CLI lists. Absent = all of `tools`. It is read again after each call. */
  activeTools?: () => readonly string[]
  /** Hears each Orbit tool that ran, so the active set can follow what the turn loaded. */
  onToolCall?: (name: string, input: unknown) => void
  /** The turn's step ceiling, from the model's context. A CLI turn that runs more tool calls is stopped. */
  maxSteps?: number
  approve?: ApproveToolCall
  /** The turn's abort: an Orbit tool that the CLI called stops with it. */
  abort?: AbortSignal
  directory?: string
  extraDirectories?: string[]
}

const storage = new AsyncLocalStorage<RuntimeTurnContext>()

export function withRuntimeTurn<T>(context: RuntimeTurnContext, fn: () => T): T {
  return storage.run(context, fn)
}

export function currentRuntimeTurn(): RuntimeTurnContext | undefined {
  return storage.getStore()
}
