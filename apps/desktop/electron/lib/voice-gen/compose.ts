import path from 'node:path'
import type { SpeechModelSpec } from '@shared/voice-gen'
import { LicenseLedger } from '../lab/license-ledger'
import { SpeechEngineRegistry } from './application/engine-registry'
import { VoiceService } from './application/voice-service'
import { BUILTIN_SPEECH_MODELS } from './catalog/builtin-models'
import { AudioCppEngine } from './adapters/audiocpp/engine'
import { resolveAudioBinary } from './adapters/audiocpp/binary'
import type { BinaryLocations } from '../lab/binary-locations'
import { StaticSpeechCatalog } from './adapters/node/static-catalog'
import { AfconvertConverter, ChainConverter, FfmpegConverter } from './adapters/node/converters'
import { NodeSpeechModelStore } from './adapters/node/model-store'
import { NodeSpeechLibrary } from './adapters/node/speech-library'
import { NodeVoiceLibrary } from './adapters/node/voice-library'
import type { VoiceEventsPort } from './ports/storage'

/**
 * The composition root of the voice section: the one place that knows which concrete adapters
 * exist and wires them to the application service. Electron and IPC stay outside (see
 * `index.ts`).
 *
 * To support another runtime: write an adapter for `SpeechEnginePort`, register it here under its
 * `engine` id, and let models choose it with `engine: '<id>'`.
 */
export interface VoiceEngineOptions {
  /** `<userData>/voice-gen`: models, voices, recordings, licences and `bin/` live under it. */
  dataDir: string
  events: VoiceEventsPort
  totalMemGb: () => number
  binaries: Omit<BinaryLocations, 'dataDir'>
  /** ffmpeg of the app (or the system), for references an `afconvert` cannot read; null = none. */
  ffmpeg: () => string | null
  /** Makes room before a model loads (the image engine on a small machine). */
  beforeLoad?: (model: SpeechModelSpec) => Promise<void> | void
  /** Idle stop of the runtime, in ms. */
  idleMs?: number
  builtin?: SpeechModelSpec[]
}

export interface VoiceEngine {
  service: VoiceService
  engine: AudioCppEngine
}

export function createVoiceEngine(options: VoiceEngineOptions): VoiceEngine {
  const where: BinaryLocations = { ...options.binaries, dataDir: options.dataDir }
  const engine = new AudioCppEngine({
    resolveBinary: () => resolveAudioBinary(where),
    runtimeDir: path.join(options.dataDir, 'runtime'),
    idleMs: options.idleMs,
  })

  // afconvert first (it is the system's and instant), ffmpeg for what it cannot read (webm from the microphone, ogg).
  const converters = process.platform === 'darwin'
    ? [new AfconvertConverter(), new FfmpegConverter(options.ffmpeg)]
    : [new FfmpegConverter(options.ffmpeg)]

  const service = new VoiceService({
    catalog: new StaticSpeechCatalog(options.builtin ?? BUILTIN_SPEECH_MODELS),
    store: new NodeSpeechModelStore({ root: path.join(options.dataDir, 'models') }),
    voices: new NodeVoiceLibrary(path.join(options.dataDir, 'voices')),
    history: new NodeSpeechLibrary(path.join(options.dataDir, 'audio')),
    events: options.events,
    engines: new SpeechEngineRegistry().register(engine),
    converter: new ChainConverter(converters),
    licenses: new LicenseLedger(path.join(options.dataDir, 'licenses.json')),
    totalMemGb: options.totalMemGb,
    beforeLoad: options.beforeLoad,
  })
  return { service, engine }
}
