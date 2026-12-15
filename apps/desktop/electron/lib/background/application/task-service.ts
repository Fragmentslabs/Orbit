import type { BackgroundTaskInfo } from '@shared/chat'
import {
  DELIVERED_LINGER_MS,
  MAX_RUNNING_PER_SESSION,
  OutputBuffer,
  TASK_TAIL_CHARS,
  isRunning,
  prune,
  toInfo,
  type TaskKind,
  type TaskOutcome,
  type TaskRecord,
  type TaskSpec,
} from '../domain/task'
import type { TaskNotifier } from '../ports/notifier'
import type { TaskRunner } from '../ports/runner'
import type { TaskStore } from '../ports/store'

export interface TaskRequest {
  sessionId: string
  title: string
  /** What the task is, for the chip: the command line or the tool's name. */
  label: string
}

export interface ServiceDeps<Opener> {
  runners: readonly TaskRunner[]
  store: TaskStore
  notifier: TaskNotifier<Opener>
  now?: () => number
  newId?: () => string
  /** Runs `fn` after `ms`. Injected so tests do not wait. */
  later?: (ms: number, fn: () => void) => void
}

interface Live<Opener> {
  record: TaskRecord
  controller: AbortController
  output: OutputBuffer
  opener: Opener | undefined
  /** Aborts work this service did not start (an adopted call): cancelling it is best effort. */
  stop?: () => void
}

/**
 * Runs work outside the turn and tells the agent when it ends.
 *
 * It is generic on purpose: what runs is a `TaskSpec` handed to whichever `TaskRunner` handles that
 * kind, so no tool needs code of its own to run here. The service owns the rules — several tasks per
 * conversation, cancel, bounded in-memory output, the small state on disk, `interrupted` after a
 * restart — and nothing else.
 */
export class BackgroundTaskService<Opener = unknown> {
  private readonly live = new Map<string, Live<Opener>>()
  private records: TaskRecord[] = []
  private saving: Promise<void> = Promise.resolve()
  private readonly now: () => number
  private readonly newId: () => string
  private readonly later: (ms: number, fn: () => void) => void
  private sequence = 0
  private closing = false

  constructor(private readonly deps: ServiceDeps<Opener>) {
    this.now = deps.now ?? Date.now
    this.newId = deps.newId ?? (() => `bg${(++this.sequence).toString(36)}${this.now().toString(36)}`)
    this.later = deps.later ?? ((ms, fn) => void setTimeout(fn, ms).unref?.())
  }

  /** Starts `spec` with the runner of its kind. Throws if the conversation has too many tasks running. */
  start(request: TaskRequest, spec: TaskSpec, opener?: Opener): BackgroundTaskInfo {
    const runner = this.deps.runners.find((r) => r.kind === spec.kind)
    if (!runner) throw new Error(`No runner for tasks of kind "${spec.kind}".`)
    const live = this.open(request, spec.kind, opener)
    void this.launch(live, runner.run(spec as never, { sessionId: live.record.sessionId, signal: live.controller.signal, report: (chunk) => live.output.append(chunk) }))
    return toInfo(live.record)
  }

  /**
   * Takes over work that is already running (a tool call that passed the time limit): it becomes a
   * task, and `cancel` is the best the caller can do to stop it.
   */
  adopt(request: TaskRequest, work: Promise<TaskOutcome>, cancel: () => void, opener?: Opener): BackgroundTaskInfo {
    const live = this.open(request, 'adopted', opener)
    live.stop = cancel
    void this.launch(live, work)
    return toInfo(live.record)
  }

  /** Cancels a running task. The agent is not told: the person (or the agent itself) asked for it. */
  cancel(id: string): boolean {
    const live = this.live.get(id)
    if (!live || !isRunning(live.record.state)) return false
    this.settle(live, 'cancelled')
    live.controller.abort()
    try {
      live.stop?.()
    } catch {
      /* best effort */
    }
    return true
  }

  /** Cancels everything a conversation has running (it was deleted, or the app is closing). */
  cancelAllOf(sessionId: string): number {
    let count = 0
    for (const live of [...this.live.values()]) if (live.record.sessionId === sessionId && this.cancel(live.record.id)) count++
    return count
  }

  /** Removes the card of an ended task. Running ones are cancelled first with `cancel`. */
  dismiss(id: string): boolean {
    const record = this.records.find((r) => r.id === id)
    if (!record || isRunning(record.state)) return false
    this.records = this.records.filter((r) => r.id !== id)
    this.publish(record.sessionId)
    this.persist()
    return true
  }

  list(sessionId?: string): BackgroundTaskInfo[] {
    this.sweep()
    return this.records.filter((r) => !sessionId || r.sessionId === sessionId).map(toInfo)
  }

  /** The end of the output of a task that is still running, for `background_list`. */
  tailOf(id: string, chars: number = TASK_TAIL_CHARS): string {
    return this.live.get(id)?.output.tail(chars) ?? ''
  }

  /**
   * To call once at startup: whatever was running when the app closed did not finish. It is kept as
   * `interrupted` (never resumed on its own: a half-done command or tool call is not safe to repeat).
   */
  async recover(): Promise<number> {
    let interrupted = 0
    const stored = await this.deps.store.load().catch(() => [] as TaskRecord[])
    const now = this.now()
    this.records = prune(
      stored.map((record) => {
        if (!isRunning(record.state)) return record
        interrupted++
        return { ...record, state: 'interrupted' as const, endedAt: now, delivered: true }
      }),
      now,
    )
    for (const sessionId of new Set(this.records.map((r) => r.sessionId))) this.publish(sessionId)
    if (interrupted > 0 || stored.length !== this.records.length) this.persist()
    return interrupted
  }

  private open(request: TaskRequest, kind: TaskKind, opener: Opener | undefined): Live<Opener> {
    const running = [...this.live.values()].filter((l) => l.record.sessionId === request.sessionId && isRunning(l.record.state))
    if (running.length >= MAX_RUNNING_PER_SESSION) {
      throw new Error(`This conversation already has ${MAX_RUNNING_PER_SESSION} background tasks running. Wait for one to finish or cancel one.`)
    }
    const record: TaskRecord = {
      id: this.newId(),
      sessionId: request.sessionId,
      title: request.title.trim().slice(0, 120) || request.label.slice(0, 120),
      kind,
      label: request.label.slice(0, 400),
      state: 'running',
      startedAt: this.now(),
      delivered: false,
    }
    const live: Live<Opener> = { record, controller: new AbortController(), output: new OutputBuffer(), opener }
    this.live.set(record.id, live)
    this.records.push(record)
    this.publish(record.sessionId)
    this.persist()
    return live
  }

  private async launch(live: Live<Opener>, work: Promise<TaskOutcome>): Promise<void> {
    let outcome: TaskOutcome
    try {
      outcome = await work
    } catch (err) {
      outcome = { ok: false, text: err instanceof Error ? err.message : String(err) }
    }
    // The app is closing: the state on disk keeps `running`, so the next start marks it `interrupted`.
    if (this.closing) return
    // Cancelled while it ran: the person already saw the card change, and nobody is told.
    if (!isRunning(live.record.state)) {
      this.live.delete(live.record.id)
      return
    }
    const tail = live.output.tail()
    const text = [outcome.text.trim(), tail.trim()].filter(Boolean).join('\n\n')
    const final: TaskOutcome = { ok: outcome.ok, text }
    live.record.error = outcome.ok ? undefined : (outcome.text.trim() || tail.trim() || 'Failed without a message.').slice(0, 600)
    this.settle(live, outcome.ok ? 'done' : 'failed')
    const { delivered } = await this.deps.notifier.finished(live.record, final, live.opener).catch(() => ({ delivered: false }))
    live.record.delivered = delivered
    this.live.delete(live.record.id)
    this.publish(live.record.sessionId)
    this.persist()
    this.later(DELIVERED_LINGER_MS + 1, () => this.sweep())
  }

  private settle(live: Live<Opener>, state: TaskRecord['state']): void {
    live.record.state = state
    live.record.endedAt = this.now()
    if (state === 'cancelled') live.record.delivered = true
    this.publish(live.record.sessionId)
    this.persist()
  }

  /** Drops what retention allows and tells the chips. */
  private sweep(): void {
    const kept = prune(this.records, this.now())
    if (kept.length === this.records.length) return
    const gone = new Set(this.records.filter((r) => !kept.includes(r)).map((r) => r.sessionId))
    this.records = kept
    for (const sessionId of gone) this.publish(sessionId)
    this.persist()
  }

  private publish(sessionId: string): void {
    try {
      this.deps.notifier.changed(
        sessionId,
        this.records.filter((r) => r.sessionId === sessionId).map(toInfo),
      )
    } catch (err) {
      console.warn('[background] notifier.changed threw:', err)
    }
  }

  /** Saves in order; a failed write is logged and the next change tries again. */
  private persist(): void {
    const snapshot = this.records.map((r) => ({ ...r }))
    this.saving = this.saving.then(() => this.deps.store.save(snapshot)).catch((err) => console.warn('[background] saving the task state failed:', err))
  }

  /**
   * The app is quitting: stops the work without recording an outcome, so what was running stays
   * `running` on disk and the next start reports it as `interrupted`.
   */
  async shutdown(): Promise<void> {
    this.closing = true
    for (const live of this.live.values()) {
      live.controller.abort()
      try {
        live.stop?.()
      } catch {
        /* best effort */
      }
    }
    await this.flush()
  }

  /** Resolves when pending writes are done (tests, shutdown). */
  async flush(): Promise<void> {
    await this.saving
  }
}
