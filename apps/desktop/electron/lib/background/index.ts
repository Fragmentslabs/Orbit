import { ipcMain } from 'electron'
import type { SendMessageInput, SessionInfo } from '@shared/chat'
import { StorageKeys } from '@shared/chat'
import { broadcastChatEvent } from '../broadcast'
import { tNow } from '../i18n'
import { readJson } from '../storage'
import { JsonTaskStore } from './adapters/json-task-store'
import { ShellRunner } from './adapters/shell-runner'
import { ToolRunner } from './adapters/tool-runner'
import { WakeNotifier } from './adapters/wake-notifier'
import { BackgroundTaskService } from './application/task-service'
import { toolsOf } from './tool-registry'

/**
 * Composition of the background tasks for the desktop app: the shell and tool runners, the JSON
 * state, and a notifier that feeds the chip and wakes the conversation up. The rules live in
 * `application/` and `domain/`; this is the only file of the module that knows Electron.
 */

/**
 * What the composition needs from the engines. Handed in by `main.ts` at startup instead of
 * imported here: the engines import the tools, the tools import this module, and a cycle would follow.
 */
export interface BackgroundHost {
  runningSessionIds: () => string[]
  /** Has the realtime call of the conversation say a note; false when there is no call. */
  speak: (sessionId: string, text: string) => boolean
  lastOpener: (sessionId: string) => SendMessageInput | null
  send: (input: SendMessageInput) => Promise<void>
}

let service: BackgroundTaskService<SendMessageInput> | null = null
let host: BackgroundHost | null = null

export function getBackgroundService(): BackgroundTaskService<SendMessageInput> {
  if (service) return service
  const notifier = new WakeNotifier({
    publish: broadcastChatEvent,
    isBusy: (sessionId) => host?.runningSessionIds().includes(sessionId) ?? false,
    isOpen: async (sessionId) => {
      const session = await readJson<SessionInfo>(StorageKeys.session(sessionId))
      return !!session && !session.archived
    },
    speak: (sessionId, text) => host?.speak(sessionId, text) ?? false,
    send: async (input) => {
      if (!host) throw new Error('Background tasks were not started.')
      await host.send(input)
    },
    fallbackOpener: (sessionId) => host?.lastOpener(sessionId) ?? null,
    t: tNow,
  })
  service = new BackgroundTaskService<SendMessageInput>({
    runners: [new ShellRunner(), new ToolRunner(toolsOf)],
    store: new JsonTaskStore(),
    notifier,
  })
  return service
}

/** At startup: marks what was running when the app closed as interrupted, and opens the chip's channels. */
export async function startBackgroundTasks(engines: BackgroundHost): Promise<void> {
  host = engines
  const tasks = getBackgroundService()
  await tasks.recover()
  ipcMain.handle('background:list', (_event, sessionId?: string) => tasks.list(sessionId))
  ipcMain.handle('background:cancel', (_event, id: string) => tasks.cancel(id))
  ipcMain.handle('background:dismiss', (_event, id: string) => tasks.dismiss(id))
}

/** At quit: stops the work without recording an outcome, so the next start reports it as interrupted. */
export async function stopBackgroundTasks(): Promise<void> {
  await service?.shutdown()
}
