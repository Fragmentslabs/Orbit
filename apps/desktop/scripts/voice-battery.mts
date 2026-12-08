/**
 * Voice battery: replays recorded (or synthetic) clips through the call engine on a virtual clock
 * and scores endpointing, interruption handling, recognition and latency.
 *
 *   npx tsx scripts/voice-battery.mts --clips .cache/voice-clips      (or: npm run voice:battery)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { SpeechToText, TurnDetector, VoiceActivityDetector } from '../../../packages/voice-call/src'
import {
  AmplitudeVad,
  CLI_USAGE,
  OracleStt,
  compareReports,
  decodeWav,
  encodeWav,
  formatComparison,
  formatMarkdown,
  parseCliArgs,
  parseManifest,
  runBattery,
  syntheticClips,
  type BatteryReport,
  type CliOptions,
  type LoadedClip,
  type ReplayDeps,
} from '../../../packages/voice-call/src/testing/replay'

const ADAPTERS = '../electron/lib/voice-call/adapters'

class Unavailable extends Error {}

function loadClips(dir: string): LoadedClip[] {
  const parsed = parseManifest(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  if (!parsed.ok) throw new Unavailable(`manifest.json is invalid:\n  - ${parsed.errors.join('\n  - ')}`)
  return parsed.manifest.clips.map((entry) => {
    const wav = decodeWav(new Uint8Array(readFileSync(join(dir, entry.file))))
    return { entry, samples: wav.samples, sampleRate: wav.sampleRate }
  })
}

function writeSynthetic(dir: string): void {
  mkdirSync(dir, { recursive: true })
  const clips = syntheticClips()
  for (const clip of clips) writeFileSync(join(dir, clip.entry.file), encodeWav(clip.samples, clip.sampleRate))
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ version: 1, clips: clips.map((c) => c.entry) }, null, 2))
}

async function createVad(choice: CliOptions['vad']): Promise<{ id: string; make: () => VoiceActivityDetector }> {
  if (choice === 'silero') {
    try {
      const mod = await import(`${ADAPTERS}/vad/index.ts`)
      const first = await mod.createDesktopSileroVad()
      return { id: 'silero', make: () => { first.reset(); return first } }
    } catch (error) {
      throw new Unavailable(`--vad silero cannot run outside Electron here: ${(error as Error).message}. Use --vad energy.`)
    }
  }
  try {
    const mod = await import(`${ADAPTERS}/vad/energy-vad.ts`)
    return { id: 'energy', make: () => new mod.EnergyVad() as VoiceActivityDetector }
  } catch {
    console.warn('desktop EnergyVad not loadable here; using the replay AmplitudeVad instead')
    return { id: 'amplitude', make: () => new AmplitudeVad() }
  }
}

async function createTurnDetector(choice: CliOptions['turnDetector']): Promise<TurnDetector | undefined> {
  if (choice === 'none') return undefined
  const userData = process.env.ORBIT_USER_DATA
  if (!userData) throw new Unavailable('--turn-detector smart-turn needs ORBIT_USER_DATA (the app data folder holding voice/models/smart-turn-v3).')
  try {
    const mod = await import(`${ADAPTERS}/turn/index.ts`)
    if (!mod.smartTurnModelInstalled(userData)) throw new Error(`model not installed under ${userData}`)
    return new mod.SmartTurnDetector(new mod.OnnxSmartTurnRunner({ modelPath: mod.smartTurnModelPath(userData) })) as TurnDetector
  } catch (error) {
    throw new Unavailable(`--turn-detector smart-turn is unavailable: ${(error as Error).message}`)
  }
}

async function createOrbitStt(): Promise<SpeechToText> {
  try {
    const mod = await import(`${ADAPTERS}/stt/index.ts`)
    return new mod.OrbitSttAdapter({ gateway: mod.createDesktopSttGateway(), preferences: mod.desktopSttPreferences }) as SpeechToText
  } catch (error) {
    throw new Unavailable(`--stt orbit needs the Electron main process (dictation engines) and cannot run from a plain Node CLI: ${(error as Error).message}. Use --stt oracle.`)
  }
}

async function buildDeps(options: CliOptions): Promise<{ deps: ReplayDeps; vadId: string; detectorId: string }> {
  const config = options.config ? JSON.parse(readFileSync(options.config, 'utf8')) : undefined
  const vad = await createVad(options.vad)
  const turnDetector = await createTurnDetector(options.turnDetector)
  const orbit = options.stt === 'orbit' ? await createOrbitStt() : null
  const deps: ReplayDeps = {
    config,
    turnDetector,
    agentDelayMs: options.agentDelayMs,
    createVad: vad.make,
    createStt: orbit ? () => orbit : ({ timeline, clock }) => new OracleStt({ timeline, clock }),
    // A real engine runs in real time: let it breathe between virtual frames.
    afterFrame: orbit ? () => new Promise((done) => setTimeout(done, 2)) : undefined,
  }
  return { deps, vadId: vad.id, detectorId: turnDetector?.id ?? 'none' }
}

export async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseCliArgs(argv)
  if (!parsed.ok) {
    console.error(`${parsed.error}\n\n${CLI_USAGE}`)
    return 2
  }
  const { options } = parsed
  if (options.help) {
    console.log(CLI_USAGE)
    return 0
  }
  try {
    if (options.writeSynthetic) {
      writeSynthetic(resolve(options.writeSynthetic))
      console.log(`Synthetic clips written to ${resolve(options.writeSynthetic)}`)
      return 0
    }
    const dir = resolve(options.clips ?? '.cache/voice-clips')
    const clips = options.synthetic ? syntheticClips() : loadClips(dir)
    const { deps, vadId, detectorId } = await buildDeps(options)
    const report = await runBattery(clips, deps, { stt: options.stt, vad: vadId, turnDetector: detectorId, generatedAt: new Date().toISOString() }, { maxWer: options.maxWer })
    console.log(formatMarkdown(report))
    const reportPath = resolve(options.report ?? join(options.synthetic ? process.cwd() : dir, 'battery-report.json'))
    mkdirSync(dirname(reportPath), { recursive: true })
    writeFileSync(reportPath, JSON.stringify(report, null, 2))
    console.log(`\nReport written to ${reportPath}`)
    if (options.compare) {
      const previous = JSON.parse(readFileSync(resolve(options.compare), 'utf8')) as BatteryReport
      console.log(`\nCompared with ${options.compare}\n${formatComparison(compareReports(previous, report))}`)
    }
    return report.summary.failed === 0 ? 0 : 1
  } catch (error) {
    if (error instanceof Unavailable) console.error(error.message)
    else console.error(`voice-battery failed: ${error instanceof Error ? error.message : String(error)}`)
    return 2
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code))
}
