export type SttChoice = 'oracle' | 'orbit'
export type VadChoice = 'energy' | 'silero'
export type TurnDetectorChoice = 'none' | 'smart-turn'

export interface CliOptions {
  readonly clips?: string
  readonly stt: SttChoice
  readonly vad: VadChoice
  readonly turnDetector: TurnDetectorChoice
  readonly config?: string
  readonly report?: string
  readonly compare?: string
  readonly synthetic: boolean
  readonly writeSynthetic?: string
  readonly agentDelayMs?: number
  readonly maxWer?: number
  readonly help: boolean
}

export type CliParse = { readonly ok: true; readonly options: CliOptions } | { readonly ok: false; readonly error: string }

function pick<T extends string>(name: string, value: string | undefined, allowed: readonly T[]): T | string {
  if (value !== undefined && (allowed as readonly string[]).includes(value)) return value as T
  return `${name} must be one of: ${allowed.join(', ')}`
}

/** Parses `voice-battery` arguments (without node and script path). */
export function parseCliArgs(argv: readonly string[]): CliParse {
  let options: CliOptions = { stt: 'oracle', vad: 'energy', turnDetector: 'none', synthetic: false, help: false }
  const stringFlags: Record<string, 'clips' | 'config' | 'report' | 'compare' | 'writeSynthetic'> = {
    '--clips': 'clips',
    '--config': 'config',
    '--report': 'report',
    '--compare': 'compare',
    '--write-synthetic': 'writeSynthetic',
  }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === '--help' || flag === '-h') options = { ...options, help: true }
    else if (flag === '--synthetic') options = { ...options, synthetic: true }
    else {
      const value = argv[++i]
      if (value === undefined || value.startsWith('--')) return { ok: false, error: `${flag} needs a value` }
      if (flag in stringFlags) options = { ...options, [stringFlags[flag]]: value }
      else if (flag === '--stt' || flag === '--vad' || flag === '--turn-detector') {
        const key = flag === '--stt' ? 'stt' : flag === '--vad' ? 'vad' : 'turnDetector'
        const allowed = flag === '--stt' ? (['oracle', 'orbit'] as const) : flag === '--vad' ? (['energy', 'silero'] as const) : (['none', 'smart-turn'] as const)
        const picked = pick(flag, value, allowed)
        if (picked !== value) return { ok: false, error: picked }
        options = { ...options, [key]: value }
      } else if (flag === '--agent-delay-ms' || flag === '--max-wer') {
        const number = Number(value)
        if (!Number.isFinite(number) || number < 0) return { ok: false, error: `${flag} needs a non-negative number` }
        options = { ...options, [flag === '--max-wer' ? 'maxWer' : 'agentDelayMs']: number }
      } else return { ok: false, error: `unknown option ${flag}` }
    }
  }
  return { ok: true, options }
}

export const CLI_USAGE = `Usage: npm run voice:battery -- [options]

  --clips <dir>            folder with manifest.json and the WAV files (default .cache/voice-clips)
  --synthetic              use the built-in synthetic clips instead of --clips
  --write-synthetic <dir>  write the synthetic clips and manifest to <dir> and exit
  --stt oracle|orbit       oracle (default) knows the reference text; orbit uses the desktop STT
  --vad energy|silero      voice activity detector (default energy)
  --turn-detector none|smart-turn
  --config <file.json>     overrides of CallConfig, e.g. {"endpointing":{"minSilenceMs":900}}
  --agent-delay-ms <n>     scripted agent time to first word (default 800)
  --max-wer <0..1>         word error rate allowed per clip (default 0.2)
  --report <file>          where to write the JSON report (default <clips>/battery-report.json)
  --compare <previous.json> print improvements and regressions against an earlier report`
