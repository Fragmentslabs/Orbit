import { BACKGROUND_NOTE_MARKER, type BackgroundTaskInfo, type ChatEvent, type SendMessageInput } from '@shared/chat'
import { TASK_TAIL_CHARS, keepTail, type TaskOutcome, type TaskRecord } from '../domain/task'
import type { TaskNotifier } from '../ports/notifier'

/** How long a finished task waits for a busy conversation before giving up (its card stays). */
const MAX_WAIT_MS = 30 * 60_000
const POLL_MS = 1_000

export interface WakeDeps {
  /** Sends a chat event to every window and to the companions. */
  publish: (event: ChatEvent) => void
  /** Is a turn of this conversation running right now? */
  isBusy: (sessionId: string) => boolean
  /** The conversation still exists and is not archived. */
  isOpen: (sessionId: string) => Promise<boolean>
  /** Has the realtime call of this conversation say it; false when there is no call. */
  speak: (sessionId: string, text: string) => boolean
  /** Starts a new turn of the conversation. */
  send: (input: SendMessageInput) => Promise<void>
  /** The options of the last turn the person started, when the task did not record its own. */
  fallbackOpener: (sessionId: string) => SendMessageInput | null
  /** Translates a fixed sentence of the app (main-process i18n). */
  t: (key: WakeKey, vars?: Record<string, string | number>) => string
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

export type WakeKey = 'background.finished' | 'background.failed' | 'background.noResult' | 'background.showMedia' | 'background.tellUser'

/** The message the model receives: what ended, what it said, and what to do with it. */
export function wakeText(task: Pick<TaskRecord, 'title' | 'state' | 'id'>, outcome: TaskOutcome, t: WakeDeps['t']): string {
  const head = t(outcome.ok ? 'background.finished' : 'background.failed', { title: task.title, id: task.id })
  const body = outcome.text.trim()
  const shown = body ? keepTail(body, TASK_TAIL_CHARS) : t('background.noResult')
  const media = /orbit-(media|audio):\/\//.test(shown) ? ` ${t('background.showMedia')}` : ''
  // What comes after the marker is for the model only: the chat's notice shows what is above it.
  return `${head}\n\n${shown}${BACKGROUND_NOTE_MARKER}${t('background.tellUser')}${media}`
}

/** Options of the turn that started the task, without what belonged only to that turn. */
export function wakeInput(
  opener: SendMessageInput,
  text: string,
  task: Pick<TaskRecord, 'title' | 'state' | 'startedAt' | 'endedAt'>,
): SendMessageInput {
  const { files: _files, retryOf: _retryOf, routineContext: _routine, ...rest } = opener
  return {
    ...rest,
    text,
    messageOrigin: 'background',
    // What the chat's line shows — the head of `text` is the sentence written for the model.
    backgroundNotice: {
      title: task.title,
      state: task.state === 'failed' ? 'failed' : 'done',
      durationMs: Math.max(0, (task.endedAt ?? Date.now()) - task.startedAt),
    },
    options: { ...opener.options, plan: undefined },
  }
}

/**
 * Tells the chip about changes and wakes the conversation up when a task ends.
 *
 * The wake is a new turn of the conversation, marked `messageOrigin: 'background'` so it is not read
 * as something the person typed. It never interrupts a turn in progress: it waits until the
 * conversation is idle, and the wakes of one conversation go one at a time (two tasks ending together
 * give two turns, not one lost report). On a realtime call the note is spoken instead.
 */
export class WakeNotifier implements TaskNotifier<SendMessageInput> {
  private readonly chains = new Map<string, Promise<unknown>>()

  constructor(private readonly deps: WakeDeps) {}

  changed(sessionId: string, tasks: BackgroundTaskInfo[]): void {
    this.deps.publish({ type: 'background', sessionId, tasks })
  }

  finished(task: TaskRecord, outcome: TaskOutcome, opener: SendMessageInput | undefined): Promise<{ delivered: boolean }> {
    const previous = this.chains.get(task.sessionId) ?? Promise.resolve()
    const next = previous.then(() => this.deliver(task, outcome, opener))
    this.chains.set(task.sessionId, next)
    void next.finally(() => {
      if (this.chains.get(task.sessionId) === next) this.chains.delete(task.sessionId)
    })
    return next
  }

  private async deliver(task: TaskRecord, outcome: TaskOutcome, opener: SendMessageInput | undefined): Promise<{ delivered: boolean }> {
    try {
      if (!(await this.waitIdle(task.sessionId))) return { delivered: false }
      if (!(await this.deps.isOpen(task.sessionId))) return { delivered: false }
      // The person may have sent something while we waited: theirs wins, and the next task in the chain waits too.
      if (this.deps.isBusy(task.sessionId)) return this.deliver(task, outcome, opener)
      const text = wakeText(task, outcome, this.deps.t)
      if (this.deps.speak(task.sessionId, text)) return { delivered: true }
      const base = opener ?? this.deps.fallbackOpener(task.sessionId)
      if (!base) return { delivered: false }
      await this.deps.send(wakeInput(base, text, task))
      return { delivered: true }
    } catch (err) {
      console.error('[background] waking the conversation failed:', err)
      return { delivered: false }
    }
  }

  private async waitIdle(sessionId: string): Promise<boolean> {
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
    const now = this.deps.now ?? Date.now
    const deadline = now() + MAX_WAIT_MS
    while (this.deps.isBusy(sessionId)) {
      if (now() > deadline) return false
      await sleep(POLL_MS)
    }
    return true
  }
}
