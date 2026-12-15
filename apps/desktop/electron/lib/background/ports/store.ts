import type { TaskRecord } from '../domain/task'

/**
 * Port: the small state of the tasks, enough to say `interrupted` after the app closed. It holds
 * records only — no output, no results.
 */
export interface TaskStore {
  load(): Promise<TaskRecord[]>
  /** Replaces everything that was stored. */
  save(records: readonly TaskRecord[]): Promise<void>
}
