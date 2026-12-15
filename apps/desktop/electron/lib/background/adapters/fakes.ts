import type { BackgroundTaskInfo } from '@shared/chat'
import type { TaskOutcome, TaskRecord, TaskSpec } from '../domain/task'
import type { TaskNotifier } from '../ports/notifier'
import type { RunContext, TaskRunner } from '../ports/runner'
import type { TaskStore } from '../ports/store'

/** In-memory store: what tests and a headless run use. */
export class MemoryTaskStore implements TaskStore {
  saved: TaskRecord[] = []
  async load(): Promise<TaskRecord[]> {
    return this.saved.map((r) => ({ ...r }))
  }
  async save(records: readonly TaskRecord[]): Promise<void> {
    this.saved = records.map((r) => ({ ...r }))
  }
}

/** Notifier that only remembers what it was told. */
export class RecordingNotifier<Opener = unknown> implements TaskNotifier<Opener> {
  readonly lists: Array<{ sessionId: string; tasks: BackgroundTaskInfo[] }> = []
  readonly finishedTasks: Array<{ task: TaskRecord; outcome: TaskOutcome; opener: Opener | undefined }> = []
  deliver = true
  changed(sessionId: string, tasks: BackgroundTaskInfo[]): void {
    this.lists.push({ sessionId, tasks })
  }
  async finished(task: TaskRecord, outcome: TaskOutcome, opener: Opener | undefined): Promise<{ delivered: boolean }> {
    this.finishedTasks.push({ task: { ...task }, outcome, opener })
    return { delivered: this.deliver }
  }
  /** The last list published for a conversation. */
  last(sessionId: string): BackgroundTaskInfo[] {
    return [...this.lists].reverse().find((l) => l.sessionId === sessionId)?.tasks ?? []
  }
}

/**
 * Runner driven by the test: `command` is the script. "ok" and "fail" end at once; "hang" ends when
 * the task is cancelled; "talk" reports output and then ends; "throw" rejects.
 */
export class ScriptedShellRunner implements TaskRunner<'shell'> {
  readonly kind = 'shell' as const
  /** Settles the pending "hold" tasks by hand. */
  private readonly holds: Array<(outcome: TaskOutcome) => void> = []
  async run(spec: Extract<TaskSpec, { kind: 'shell' }>, { signal, report }: RunContext): Promise<TaskOutcome> {
    switch (spec.command) {
      case 'ok':
        return { ok: true, text: 'done' }
      case 'fail':
        return { ok: false, text: 'it broke' }
      case 'throw':
        throw new Error('spawn failed')
      case 'talk':
        report('line 1\n')
        report('line 2\n')
        return { ok: true, text: 'done' }
      case 'hold':
        return new Promise((resolve) => {
          this.holds.push(resolve)
          signal.addEventListener('abort', () => resolve({ ok: false, text: 'aborted' }), { once: true })
        })
      default:
        // "hang" and anything else: waits for the cancel.
        return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ ok: false, text: 'aborted' }), { once: true }))
    }
  }
  /** Finishes the oldest pending "hold" task. */
  release(outcome: TaskOutcome = { ok: true, text: 'released' }): void {
    this.holds.shift()?.(outcome)
  }
}
