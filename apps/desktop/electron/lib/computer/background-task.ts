/**
 * Computer tasks that outlive the turn that started them.
 *
 * `computer_task` used to hold the conversation until its subagent finished (up to 40 steps), so on a
 * call or in the overlay nobody could talk to the assistant meanwhile. Here the work is started and
 * the caller waits only a short while: a task that finishes within it answers in the same turn, the
 * others keep going and report back through `onFinish` (a new turn of the conversation).
 *
 * No Electron and no model in this module: the work arrives as a function, so the rules (one task
 * per conversation, wait-or-detach, cancel) are tested on their own.
 */

export type TaskState = 'running' | 'done' | 'failed' | 'cancelled'

export interface BackgroundTask {
  readonly id: string
  readonly sessionId: string
  readonly goal: string
  readonly startedAt: number
  state: TaskState
  /** The report of a finished task, or the error message of a failed one. */
  report: string
  /** Settles when the task ends, whatever the outcome; never rejects. */
  readonly settled: Promise<void>
  readonly signal: AbortSignal
}

export interface StartOptions {
  sessionId: string
  goal: string
  /** The work. Receives the signal that `cancelTasksOf` aborts. */
  run: (signal: AbortSignal) => Promise<string>
  /** Called once when the task ends — NOT when the caller is still waiting for it (see `delegate`). */
  onFinish?: (task: BackgroundTask) => void
}

const running = new Map<string, BackgroundTask>()
let sequence = 0

/** The task of this conversation that is still running, if any. */
export function runningTaskOf(sessionId: string): BackgroundTask | undefined {
  return running.get(sessionId)
}

export function hasRunningTask(sessionId: string): boolean {
  return running.has(sessionId)
}

/** Aborts the task of a conversation (Stop, ⌘⇧.). Returns whether there was one. */
export function cancelTasksOf(sessionId: string): boolean {
  const task = running.get(sessionId)
  if (!task) return false
  task.state = 'cancelled'
  controllers.get(task.id)?.abort()
  return true
}

const controllers = new Map<string, AbortController>()

/**
 * Starts the work. One task per conversation: the computer has one pointer, so a second goal
 * running beside the first would only fight it. Returns null when one is already running.
 */
export function startTask(options: StartOptions): BackgroundTask | null {
  if (running.has(options.sessionId)) return null
  const controller = new AbortController()
  const id = `ct${(++sequence).toString(36)}${Date.now().toString(36)}`
  let finish!: () => void
  const settled = new Promise<void>((resolve) => {
    finish = resolve
  })
  const task: BackgroundTask = {
    id,
    sessionId: options.sessionId,
    goal: options.goal,
    startedAt: Date.now(),
    state: 'running',
    report: '',
    settled,
    signal: controller.signal,
  }
  running.set(options.sessionId, task)
  controllers.set(id, controller)
  void options
    .run(controller.signal)
    .then(
      (report) => {
        if (task.state === 'running') task.state = 'done'
        task.report = report
      },
      (err: unknown) => {
        if (task.state === 'running') task.state = 'failed'
        task.report = err instanceof Error ? err.message : String(err)
      },
    )
    .finally(() => {
      if (running.get(options.sessionId) === task) running.delete(options.sessionId)
      controllers.delete(id)
      finish()
    })
  return task
}

/** `onFinish` callbacks of tasks still being waited for; only a detached task fires its own. */
const finishers = new Map<string, (task: BackgroundTask) => void>()

export type Delegation = { kind: 'finished'; task: BackgroundTask } | { kind: 'running'; task: BackgroundTask } | { kind: 'busy'; task: BackgroundTask }

/**
 * Starts a task and waits up to `waitMs` for it. Finished in time: the caller gets the report and
 * answers in its own turn. Not finished: the caller is told it is running, ends its turn, and
 * `onFinish` fires when the task ends — the conversation was free in between.
 */
export async function delegate(options: StartOptions & { waitMs: number; sleep?: (ms: number) => Promise<'timeout'> }): Promise<Delegation> {
  const existing = running.get(options.sessionId)
  if (existing) return { kind: 'busy', task: existing }
  const task = startTask(options)!
  if (options.onFinish) finishers.set(task.id, options.onFinish)
  const sleep = options.sleep ?? ((ms: number) => new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), ms)))
  const winner = await Promise.race([task.settled.then(() => 'settled' as const), sleep(options.waitMs)])
  if (winner === 'settled') {
    finishers.delete(task.id)
    return { kind: 'finished', task }
  }
  void task.settled.then(() => {
    const finisher = finishers.get(task.id)
    finishers.delete(task.id)
    if (finisher && task.state !== 'cancelled') finisher(task)
  })
  return { kind: 'running', task }
}
