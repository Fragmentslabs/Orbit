import { ipcMain, type WebContents } from 'electron'
import { subscribeChatEvents } from '../chat-event-bus'
import { getAppSettings } from '../app-settings'
import { CallService, type CallHost } from './call-service'
import { composeCall } from './composition'
import { desktopCompositionDeps } from './composition-desktop'
import { CALL_CHANNELS, type CallStartRequest, type CallTurnConfig, type PlaybackAck } from './protocol'
import { setCallSessionFactory } from './transport'

let service: CallService | null = null

async function runningSessionIds(): Promise<Set<string>> {
  const [{ getRunningSessionIds }, { getLoopRunningSessionIds }, { getOrchestrationRunningSessionIds }] = await Promise.all([
    import('../chat-engine'),
    import('../loop-engine'),
    import('../orchestrator'),
  ])
  return new Set([...getRunningSessionIds(), ...getLoopRunningSessionIds(), ...getOrchestrationRunningSessionIds()])
}

function hostOf(contents: WebContents): CallHost {
  return {
    id: contents.id,
    send: (channel, payload) => {
      if (!contents.isDestroyed()) contents.send(channel, payload)
    },
    onGone: (listener) => {
      const onNavigate = (_event: unknown, _url: string, isInPlace: boolean, isMainFrame: boolean): void => {
        if (isMainFrame && !isInPlace) listener()
      }
      contents.once('destroyed', listener)
      contents.on('did-start-navigation', onNavigate)
      contents.on('render-process-gone', listener)
      return () => {
        contents.removeListener('destroyed', listener)
        contents.removeListener('did-start-navigation', onNavigate)
        contents.removeListener('render-process-gone', listener)
      }
    },
  }
}

function getService(): CallService {
  service ??= new CallService({
    compose: (input) => composeCall({ ...input, deps: desktopCompositionDeps() }),
    voiceSettings: () => getAppSettings().voice,
    isSessionRunning: async (sessionId) => (await runningSessionIds()).has(sessionId),
    subscribeChat: subscribeChatEvents,
    now: () => Date.now(),
    log: (message) => console.log(message),
    // Imported on use, like the synthesis source: loading the call does not pull the voice module in.
    warmSpeech: () => void import('../voice').then((voice) => voice.warmSpeech()).catch(() => {}),
  })
  return service
}

/** Conversation of the realtime call in progress, if any (no notification banners for it). */
export function activeCallSessionId(): string | null {
  return service?.activeSessionId() ?? null
}

/** Speaks `note` in the realtime call of this conversation, if there is one (see CallService.announce). */
export function announceToCall(sessionId: string, note: string): boolean {
  return service?.announce(sessionId, note) ?? false
}

/** Realtime voice call channels (`voicecall:*`, see protocol.ts). */
export function registerVoiceCallIpc(): void {
  // The phone's calls run the same engine as the desktop's: this is what lets a paired phone see
  // `realtimeCall` in the voice status and open a streaming call through the companion socket.
  setCallSessionFactory((sink, options) =>
    composeCall({
      sessionId: options.sessionId,
      language: options.language,
      voice: getAppSettings().voice,
      sink,
      deps: desktopCompositionDeps(),
    }),
  )
  ipcMain.handle(CALL_CHANNELS.start, async (event, request: CallStartRequest) => {
    return getService().start(hostOf(event.sender), request)
  })
  ipcMain.handle(CALL_CHANNELS.hangup, (event) => getService().hangUp(event.sender.id))
  ipcMain.on(CALL_CHANNELS.turn, (event, turn: CallTurnConfig) => getService().updateTurn(event.sender.id, turn ?? {}))
  ipcMain.on(CALL_CHANNELS.interrupt, (event) => getService().interrupt(event.sender.id))
  ipcMain.on(CALL_CHANNELS.speak, (event, text: unknown) => {
    if (typeof text === 'string') getService().speak(event.sender.id, text)
  })
  ipcMain.on(CALL_CHANNELS.audio, (event, payload: unknown) => getService().pushAudio(event.sender.id, payload))
  ipcMain.on(CALL_CHANNELS.playback, (event, ack: PlaybackAck) => getService().ack(event.sender.id, ack))
}
