import { StorageKeys, type SessionInfo, type SendMessageInput } from '@shared/chat'
import { tNow } from '../i18n'
import { readJson } from '../storage'
import type { BackgroundTask } from './background-task'

/**
 * A computer task that kept running after the turn that started it has reported: this turns its
 * report into a new turn of the conversation, so the assistant says the outcome (on a call, out
 * loud) without having held the conversation while it worked.
 *
 * Same shape as the subchat wake: the new turn waits for the conversation to be idle (the person
 * may be talking right now), is marked `messageOrigin: 'computer'` so it is not read as something
 * they typed, and keeps the options of the turn that started the task (overlay, voice call), so the
 * answer is as short as the one they were already getting.
 */

const MAX_WAIT_MS = 10 * 60_000
const POLL_MS = 1_000
const MAX_REPORT = 3_000

async function waitIdle(sessionId: string, running: () => string[]): Promise<boolean> {
  const deadline = Date.now() + MAX_WAIT_MS
  while (running().includes(sessionId)) {
    if (Date.now() > deadline) return false
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
  return true
}

/** The message the model receives: what happened, then the subagent's report. */
export function taskWakeText(task: Pick<BackgroundTask, 'goal' | 'state' | 'report'>): string {
  const head = tNow(task.state === 'failed' ? 'computer.taskFailed' : 'computer.taskFinished', { goal: task.goal.slice(0, 160) })
  const report = task.report.trim()
  return `${head}\n\n${report.length > MAX_REPORT ? `${report.slice(0, MAX_REPORT)}…` : report || '(no report)'}`
}

/** Options of the turn that started the task, without what belonged only to that turn. */
export function wakeInput(opener: SendMessageInput, text: string): SendMessageInput {
  const { files: _files, retryOf: _retryOf, routineContext: _routine, ...rest } = opener
  return { ...rest, text, messageOrigin: 'computer', options: { ...opener.options, plan: undefined } }
}

export async function wakeAfterTask(task: BackgroundTask, opener: SendMessageInput): Promise<void> {
  // Loaded here, not at the top: the pure parts of this module are tested without Electron.
  const [{ BrowserWindow }, { getRunningSessionIds }, { endActivity }] = await Promise.all([
    import('electron'),
    import('../chat-engine'),
    import('./session'),
  ])
  // The turn that started it is over, and the control of the computer stayed on while the task
  // ran: it goes back to "off" now that the work really is done.
  endActivity(task.sessionId)
  try {
    if (!(await waitIdle(task.sessionId, getRunningSessionIds))) return
    const session = await readJson<SessionInfo>(StorageKeys.session(task.sessionId))
    if (!session || session.archived) return
    // The person may have started another turn while we waited: theirs wins, the report stays in the log.
    if (getRunningSessionIds().includes(task.sessionId)) return
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return
    const text = taskWakeText(task)
    // A realtime call speaks it through its own agent turn, once the line is quiet.
    const { announceToCall } = await import('../voice-call/ipc')
    if (announceToCall(task.sessionId, text)) return
    const { dispatchSend } = await import('../send-dispatch')
    await dispatchSend(win, wakeInput(opener, text))
  } catch (err) {
    console.error('[computer_task] waking the conversation failed:', err)
  }
}
