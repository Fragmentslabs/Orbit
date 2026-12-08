import { getAppSettings } from '../../../app-settings'
import type { SttGateway, SttPreferences } from './gateway'

/**
 * Real wiring: Orbit's dictation facade. The facade is imported lazily so loading the adapters
 * does not pull Electron and the native engines into modules (or tests) that never open a call.
 */
export function createDesktopSttGateway(): SttGateway {
  type Facade = typeof import('../../../voice')
  let loaded: Facade | null = null
  const facade = async (): Promise<Facade> => (loaded ??= await import('../../../voice'))
  return {
    async start(request, onPartial) {
      const { startVoiceSttSession } = await facade()
      return startVoiceSttSession(
        {
          engine: request.engine,
          modelId: request.modelId,
          language: request.language,
          threads: request.threads,
          sampleRate: request.sampleRate,
          live: true,
        },
        onPartial,
      )
    },
    push(id, pcm) {
      // `start` loaded the facade before any id existed, so this stays synchronous (hot path).
      loaded?.pushVoiceSttAudio(id, pcm)
    },
    async stop(id) {
      const { stopVoiceSttSession } = await facade()
      return stopVoiceSttSession(id)
    },
    async cancel(id) {
      const { cancelVoiceSttSession } = await facade()
      await cancelVoiceSttSession(id)
    },
  }
}

/** The user's dictation settings (Settings → Voice), read at the moment a session opens. */
export function desktopSttPreferences(): SttPreferences {
  const stt = getAppSettings().voice.stt
  return { engine: stt.engine, modelId: stt.modelId, language: stt.language, threads: stt.threads }
}
