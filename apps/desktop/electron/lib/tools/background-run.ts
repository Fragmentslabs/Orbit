import os from 'node:os'
import { tool } from 'ai'
import { z } from 'zod'
import type { SendMessageInput } from '@shared/chat'
import { getBackgroundService } from '../background'
import { canRunInBackground } from '../background/domain/task'
import type { ToolContext } from './context'

/**
 * `background_run`, `background_cancel` and `background_list`: the agent's handle on tasks that run
 * outside the turn. One wrapper tool instead of a flag on every tool — any shell command and any
 * other tool of the conversation can run here, the tools themselves know nothing about it, and the
 * permission rules look through the wrapper (see permission/rules.ts).
 */

const DESCRIPTION =
  'Runs a shell command OR another tool in the BACKGROUND and returns at once, so the conversation stays free. ' +
  'Use it for what takes long and that you do not need to wait for: rendering, generating images or audio, big builds, downloads. ' +
  'You are woken up with the result when it ends, and the user sees it running in the chat — do not poll, and do not call it again for the same job. ' +
  'Give `command` for a shell command, OR `tool` + `input` for any other tool (same arguments you would give it directly). ' +
  'Calls that run past about a minute move to the background on their own, so use this when you already know it will be long, or when the user asked for it. ' +
  'Tools that wait for the user or drive the screen (question, subagent, computer_task, cu_*, panel_*, browser_*) cannot run here. ' +
  'For a dev server or watcher that never ends, use bash_background instead.'

export function createBackgroundRunTools(input: SendMessageInput, ctx: ToolContext | null) {
  return {
    background_run: tool({
      description: DESCRIPTION,
      inputSchema: z.object({
        title: z.string().min(2).describe('Short name of the job, shown to the user in the chat (in the language of the conversation)'),
        command: z.string().optional().describe('Shell command to run (runs in the working folder)'),
        tool: z.string().optional().describe('Name of another tool to run, instead of a command'),
        input: z.record(z.string(), z.unknown()).optional().describe('Arguments of that tool, exactly as for a direct call'),
      }),
      execute: async ({ title, command, tool: toolName, input: toolInput }) => {
        const service = getBackgroundService()
        try {
          if (command && toolName) return 'Give either `command` or `tool`, not both.'
          if (command) {
            const info = service.start({ sessionId: input.sessionId, title, label: command }, { kind: 'shell', command, cwd: ctx?.directory ?? os.homedir() }, input)
            return started(info.id, title)
          }
          if (toolName) {
            if (!canRunInBackground(toolName)) return `"${toolName}" cannot run in the background: it is tied to this turn. Call it directly.`
            const info = service.start({ sessionId: input.sessionId, title, label: toolName }, { kind: 'tool', tool: toolName, input: toolInput ?? {} }, input)
            return started(info.id, title)
          }
          return 'Give `command` (a shell command) or `tool` and `input` (another tool).'
        } catch (err) {
          return `Error: ${(err as Error).message}`
        }
      },
    }),

    background_cancel: tool({
      description: 'Cancels a background task by its id (from background_run or background_list). Use it when the user asks to stop it or the job is no longer needed.',
      inputSchema: z.object({ id: z.string().describe('Task id') }),
      execute: async ({ id }) => {
        const service = getBackgroundService()
        const task = service.list(input.sessionId).find((t) => t.id === id)
        if (!task) return `No background task ${id} in this conversation.`
        return service.cancel(id) ? `Task ${id} ("${task.title}") cancelled.` : `Task ${id} is not running (${task.state}).`
      },
    }),

    background_list: tool({
      description: 'Lists the background tasks of this conversation with their state, and the latest output of the ones still running.',
      inputSchema: z.object({}),
      execute: async () => {
        const service = getBackgroundService()
        const tasks = service.list(input.sessionId)
        if (tasks.length === 0) return 'No background tasks in this conversation.'
        return tasks
          .map((t) => {
            const seconds = Math.round(((t.endedAt ?? Date.now()) - t.startedAt) / 1000)
            const tail = t.state === 'running' ? service.tailOf(t.id, 600).trim() : ''
            return `• ${t.title} (id ${t.id}) — ${t.state}, ${seconds}s${t.error ? `: ${t.error}` : ''}${tail ? `\n  last output: ${tail}` : ''}`
          })
          .join('\n')
      },
    }),
  }
}

function started(id: string, title: string): string {
  return `Started in the background: "${title}" (task id ${id}). The user sees it running in the chat. You will be woken up with the result when it finishes — end this turn by telling the user, in one short sentence, that it is running; do not wait for it.`
}
