import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { SoundVariant } from '@shared/sound-gen'
import { SoundEngineError } from '../../domain/errors'
import { wavDurationMs } from '../../domain/wav'
import type { GenerateInput, SoundAudio, SoundEnginePort, SoundEngineStatus } from '../../ports/sound-engine'

/** Where the runtime and its weights are; read again on every generation (the setup can change). */
export interface Sa3CppConfig {
  binaryPath: string
  modelsDir: string
}

/** The last non-empty line of the runtime's stderr, which is where it puts its errors. */
function lastLine(text: string): string {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  return lines.at(-1) ?? ''
}

/**
 * The CLI arguments of one generation. Exported so the test pins the exact command the runtime
 * receives: `sa3-generate --model <variant> --models-dir <dir> --prompt ... --out ...`.
 */
export function buildGenerateArgs(input: {
  variant: SoundVariant
  modelsDir: string
  prompt: string
  negativePrompt?: string
  durationSeconds: number
  steps: number
  seed: number
  cfgScale?: number
  outPath: string
}): string[] {
  const args = [
    '--model',
    input.variant,
    '--models-dir',
    input.modelsDir,
    '--prompt',
    input.prompt,
    '--duration',
    String(input.durationSeconds),
    '--steps',
    String(input.steps),
    '--seed',
    String(input.seed),
    '--out',
    input.outPath,
  ]
  const negative = input.negativePrompt?.trim()
  // The negative prompt only means something with classifier-free guidance.
  if (negative) args.push('--cfg-scale', String(input.cfgScale ?? 5), '--negative-prompt', negative)
  else if (input.cfgScale !== undefined) args.push('--cfg-scale', String(input.cfgScale))
  return args
}

/**
 * Runs sa3.cpp's `sa3-generate` CLI. One process per generation: the model is loaded, one WAV is
 * written and the process exits, so nothing stays in memory between jobs. Cancelling kills it.
 */
export class Sa3CppEngine implements SoundEnginePort {
  readonly engine = 'sa3cpp'
  private child: ChildProcess | null = null
  private variant: SoundVariant | null = null

  constructor(private readonly config: () => Promise<Sa3CppConfig>) {}

  async generate(input: GenerateInput): Promise<SoundAudio> {
    if (this.child) throw new SoundEngineError('busy', 'a generation is already running')
    const { binaryPath, modelsDir } = await this.config()
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'orbit-sa3-'))
    const outPath = path.join(dir, 'out.wav')
    try {
      input.onProgress({ stage: 'loading' })
      const args = buildGenerateArgs({
        variant: input.model.id,
        modelsDir,
        prompt: input.prompt,
        negativePrompt: input.negativePrompt,
        durationSeconds: input.durationSeconds,
        steps: input.steps,
        seed: input.seed,
        cfgScale: input.cfgScale,
        outPath,
      })
      await this.run(binaryPath, args, dir, input)
      const wav = new Uint8Array(await fs.readFile(outPath))
      return { wav, durationMs: wavDurationMs(wav) }
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  }

  private run(binaryPath: string, args: string[], cwd: string, input: GenerateInput): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(binaryPath, args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] })
      this.child = child
      this.variant = input.model.id
      input.onProgress({ stage: 'generating' })
      let stderr = ''
      let settled = false
      const onAbort = () => child.kill('SIGTERM')
      input.signal.addEventListener('abort', onAbort, { once: true })
      const settle = (finish: () => void) => {
        if (settled) return
        settled = true
        input.signal.removeEventListener('abort', onAbort)
        this.child = null
        this.variant = null
        finish()
      }
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-8000)
      })
      child.once('error', (err) => settle(() => reject(new SoundEngineError('engine-unavailable', err.message))))
      child.once('close', (code) =>
        settle(() => {
          if (input.signal.aborted) reject(new SoundEngineError('cancelled', 'generation cancelled'))
          else if (code === 0) resolve()
          else reject(new SoundEngineError('generation-failed', lastLine(stderr) || `the runtime exited with code ${code}`))
        }),
      )
    })
  }

  status(): SoundEngineStatus {
    return { running: this.child !== null, variant: this.variant ?? undefined }
  }

  async release(): Promise<void> {
    this.child?.kill('SIGTERM')
    this.child = null
    this.variant = null
  }
}
