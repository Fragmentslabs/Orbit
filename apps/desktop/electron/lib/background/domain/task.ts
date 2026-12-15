import type { BackgroundTaskInfo, BackgroundTaskState } from '@shared/chat'

/**
 * Background tasks: the rules, with no Electron, no model and no network.
 *
 * A task is any shell command or any tool call that was moved out of the turn so the conversation
 * stays free. This module only knows what a task is, how it ends and how long its traces live.
 */

export type { BackgroundTaskState }

/** What runs. `adopted` is a tool call that was already running when it passed the time limit. */
export type TaskSpec =
  | { kind: 'shell'; command: string; cwd: string }
  | { kind: 'tool'; tool: string; input: unknown }

export type TaskKind = TaskSpec['kind'] | 'adopted'

/** The small state kept on disk — never the output (see TASK_TAIL_CHARS). */
export interface TaskRecord extends BackgroundTaskInfo {
  /** The outcome already reached the conversation (or there was nobody to tell). */
  delivered: boolean
}

export interface TaskOutcome {
  /** false = the work ran and reported a failure (a non-zero exit code, a tool that returned an error). */
  ok: boolean
  /** What the agent should read: the tool's result, or the end of the command's output. */
  text: string
}

/** How long a call may run inside the turn before it moves to the background on its own. */
export const BACKGROUND_AFTER_MS = 60_000

/** Output kept in memory per task. Older output is dropped: nothing is written to disk. */
export const TASK_OUTPUT_CHARS = 20_000

/** What of that output the agent receives when the task ends. */
export const TASK_TAIL_CHARS = 4_000

/** Ended tasks stay in the list (and on disk) this long, so the chip can say what happened. */
export const ENDED_RETENTION_MS = 24 * 60 * 60_000

/** Tasks per conversation that may run at once. */
export const MAX_RUNNING_PER_SESSION = 8

/**
 * Tools that never move to the background, by the time limit or by `background_run`. They are
 * tied to the turn that called them: they wait for the person, drive the live screen, or already
 * have their own way of outliving the turn.
 */
export const FOREGROUND_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'question',
  'subagent',
  'computer_task',
  'end_call',
  'todowrite',
  'bash', // moves to the background by itself (see tools/shell.ts)
  'bash_background',
  'bash_list',
  'bash_kill',
  'bash_output',
  'background_run',
  'background_cancel',
  'background_list',
  'suggest_subchat',
  'open_subchat',
  'send_to_subchat',
])

/** Families of tools that drive live UI state of the turn (screen, browser, panel). */
const FOREGROUND_ONLY_PREFIXES = ['cu_', 'panel_', 'browser_', 'overlay_'] as const

export function canRunInBackground(tool: string): boolean {
  if (FOREGROUND_ONLY_TOOLS.has(tool)) return false
  return !FOREGROUND_ONLY_PREFIXES.some((prefix) => tool.startsWith(prefix))
}

/** Keeps the last `max` characters. */
export function keepTail(text: string, max: number): string {
  return text.length > max ? text.slice(text.length - max) : text
}

/** Output of a task: bounded, in memory only. */
export class OutputBuffer {
  private text = ''
  constructor(private readonly max: number = TASK_OUTPUT_CHARS) {}
  append(chunk: string): void {
    this.text = keepTail(this.text + chunk, this.max)
  }
  tail(chars: number = TASK_TAIL_CHARS): string {
    return keepTail(this.text, chars)
  }
}

export function isRunning(state: BackgroundTaskState): boolean {
  return state === 'running'
}

/** What may be removed from disk now: delivered and old, or old whatever its state. */
export function prune(records: readonly TaskRecord[], now: number): TaskRecord[] {
  return records.filter((record) => {
    if (isRunning(record.state)) return true
    if (record.state === 'interrupted') return now - (record.endedAt ?? record.startedAt) < ENDED_RETENTION_MS
    // A delivered outcome is in the conversation already: the chip only lingers a moment.
    const age = now - (record.endedAt ?? record.startedAt)
    return record.delivered ? age < DELIVERED_LINGER_MS : age < ENDED_RETENTION_MS
  })
}

/** How long the chip of a delivered task stays, so the person sees it end. */
export const DELIVERED_LINGER_MS = 30_000

export function toInfo(record: TaskRecord): BackgroundTaskInfo {
  const { delivered: _delivered, ...info } = record
  return info
}
