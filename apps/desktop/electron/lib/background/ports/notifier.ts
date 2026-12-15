import type { BackgroundTaskInfo } from '@shared/chat'
import type { TaskOutcome, TaskRecord } from '../domain/task'

/**
 * Port: how the rest of the app hears about tasks.
 *
 * `changed` feeds the chip; `finished` hands the outcome to the agent (a new turn, or a spoken note
 * on a call). `opener` is whatever the caller gave when it started the task — the notifier needs it to
 * build the turn that tells the agent (model, options, folder), and the service never looks inside.
 */
export interface TaskNotifier<Opener = unknown> {
  /** The full list of a conversation changed. */
  changed(sessionId: string, tasks: BackgroundTaskInfo[]): void
  /**
   * The task ended on its own (done or failed — a cancelled one is not reported). Resolves once the
   * agent has been told, or there was nobody to tell; `delivered` is false when the delivery was given up.
   * Never rejects.
   */
  finished(task: TaskRecord, outcome: TaskOutcome, opener: Opener | undefined): Promise<{ delivered: boolean }>
}
