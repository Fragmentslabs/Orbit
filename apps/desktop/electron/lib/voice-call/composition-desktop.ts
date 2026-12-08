import { app } from 'electron'
import { createDesktopCallPorts } from './adapters/compose'
import { createDesktopSileroVad } from './adapters/vad/desktop-silero'
import {
  OnnxSmartTurnRunner,
  SmartTurnDetector,
  downloadSmartTurnModel,
  smartTurnModelInstalled,
  smartTurnModelPath,
} from './adapters/turn'
import type { CompositionDeps } from './composition'

/** The real wiring: Orbit's engines, Silero, and the Smart Turn model under `userData`. */
export function desktopCompositionDeps(): CompositionDeps {
  const userData = app.getPath('userData')
  return {
    createPorts: createDesktopCallPorts,
    createSileroVad: () => createDesktopSileroVad(),
    smartTurn: {
      isInstalled: () => smartTurnModelInstalled(userData),
      create: () => new SmartTurnDetector(new OnnxSmartTurnRunner({ modelPath: smartTurnModelPath(userData) })),
      download: () => downloadSmartTurnModel(userData),
    },
    log: (message) => console.warn(message),
  }
}
