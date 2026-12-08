import { createRequire } from 'node:module'
import { createSherpaClassifier, type SherpaVadModule } from './sherpa-classifier'
import { SileroVad, type SileroVadOptions } from './silero-vad'

/**
 * Real wiring of the Silero VAD: loads `sherpa-onnx-node` the way `voice/parakeet.ts` does and
 * makes sure the model file is on disk (it is downloaded together with Parakeet; this fetches it
 * if the user only uses Whisper). Rejects when the addon or the model is unavailable, so the
 * caller can fall back to `EnergyVad`.
 */
export async function createDesktopSileroVad(
  options: Pick<SileroVadOptions, 'threshold' | 'hangoverWindows' | 'onsetWindows'> = {},
): Promise<SileroVad> {
  const sherpa = loadSherpa()
  const { ensureSileroVad } = await import('../../../voice/models-store')
  const modelPath = await ensureSileroVad()
  return new SileroVad({ ...options, classifier: createSherpaClassifier({ sherpa, modelPath }) })
}

function loadSherpa(): SherpaVadModule {
  try {
    return createRequire(import.meta.url)('sherpa-onnx-node') as SherpaVadModule
  } catch (err) {
    throw new Error(`sherpa-onnx-node is not available: ${err instanceof Error ? err.message : String(err)}`)
  }
}
