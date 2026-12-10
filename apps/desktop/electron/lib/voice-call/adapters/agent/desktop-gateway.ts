import { StorageKeys, type ChatMessage, type SessionInfo } from '@shared/chat'
import { subscribeChatEvents } from '../../../chat-event-bus'
import type { AgentSessionContext, ChatGateway } from './gateway'
import type { CallTurnConfig } from '../../protocol'

/**
 * Real wiring of the chat engine. Everything is imported lazily: the engine, storage and the
 * Electron windows are only touched when a call actually talks to the agent.
 */
export function createDesktopChatGateway(): ChatGateway {
  return {
    subscribe(listener) {
      // Synchronous on purpose: the adapter subscribes before sending and must not miss the
      // first event. The bus is a plain module with no Electron dependency.
      return subscribeChatEvents(listener)
    },
    async send(input) {
      const [{ getMainWindow }, { dispatchSend }] = await Promise.all([import('../../../main-window'), import('../../../send-dispatch')])
      const win = getMainWindow()
      if (!win) throw new Error('there is no main window to run the chat turn in')
      await dispatchSend(win, input)
    },
    abort(sessionId) {
      void import('../../../send-dispatch').then(({ abortSession }) => abortSession(sessionId))
    },
    async loadMessages(sessionId) {
      const { readJson } = await import('../../../storage')
      return (await readJson<ChatMessage[]>(StorageKeys.messages(sessionId))) ?? []
    },
    async saveMessages(sessionId, messages) {
      const { writeJson } = await import('../../../storage')
      await writeJson(StorageKeys.messages(sessionId), messages)
    },
    emit(event) {
      void import('../../../broadcast').then(({ broadcastChatEvent }) => broadcastChatEvent(event))
    },
  }
}

/**
 * Model of the turn: the one chosen for this chat, else the one selected on the desktop (what the
 * phone's `messages:send` does), plus the session's mode and folders and the app language.
 */
export async function resolveDesktopSessionContext(
  sessionId: string,
  preferredModel?: { providerId: string; modelId: string },
  turn?: CallTurnConfig,
): Promise<AgentSessionContext> {
  const [{ readJson }, { getSessionModelsCache }, { readAppLanguage }] = await Promise.all([
    import('../../../storage'),
    import('../../../companion-http'),
    import('../../../app-language'),
  ])
  const session = await readJson<SessionInfo>(StorageKeys.session(sessionId))
  if (!session) throw new Error(`session not found: ${sessionId}`)
  const model =
    preferredModel ??
    getSessionModelsCache()[sessionId] ??
    (await readJson<{ providerId: string; modelId: string }>(StorageKeys.selectedModel))
  if (!model) throw new Error('no model is selected: pick one in the chat before calling')
  return {
    providerId: model.providerId,
    modelId: model.modelId,
    mode: session.mode,
    directory: session.directory,
    extraDirectories: session.extraDirectories,
    language: await readAppLanguage(),
    // The autonomy selector governs the call too, and keeps governing mid-answer (each tool asks
    // the current level of this chat) — see permission/global-mode.ts.
    options: { followGlobalPermission: true, ...turn?.options },
    ...(turn?.visionModel ? { visionModel: turn.visionModel } : {}),
  }
}
