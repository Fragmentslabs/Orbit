import type { TaskOutcome, TaskSpec } from '../domain/task'

/** What a runner gets to work with. */
export interface RunContext {
  /** The conversation that owns the task. */
  sessionId: string
  /** Aborted when the task is cancelled. A runner must stop, or at least stop caring, when it fires. */
  signal: AbortSignal
  /** Output as it appears (stdout/stderr). Kept in a bounded buffer by the service, never on disk. */
  report: (chunk: string) => void
}

/**
 * Port: how one kind of work is executed. The service knows nothing about shells or tools; an
 * adapter per kind does (`shell` runs a command, `tool` calls a tool through Orbit's own executor).
 * A runner rejects (or returns `ok: false`) when the work fails; it never leaves the promise pending
 * after `signal` fires.
 */
export interface TaskRunner<K extends TaskSpec['kind'] = TaskSpec['kind']> {
  readonly kind: K
  run(spec: Extract<TaskSpec, { kind: K }>, context: RunContext): Promise<TaskOutcome>
}
