import type { ToolSet } from 'ai'

/**
 * The tools each conversation was given on its latest turn, as they were BEFORE the time limit
 * wrapper (see tools/auto-background.ts). A task that calls a tool runs this set's `execute`, the
 * same executor the turn uses, so every tool works in the background with no code of its own.
 * Held in memory only: the closures live as long as the app does.
 */
const sets = new Map<string, ToolSet>()

export function rememberTools(sessionId: string, tools: ToolSet): void {
  sets.set(sessionId, tools)
}

export function toolsOf(sessionId: string): ToolSet | undefined {
  return sets.get(sessionId)
}

export function forgetTools(sessionId: string): void {
  sets.delete(sessionId)
}
