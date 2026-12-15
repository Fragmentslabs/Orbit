import { spawn } from 'node:child_process'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ImageEngineError } from '../../domain/errors'
import type { EngineImage, ImageUpscalerPort, UpscaleInput } from '../../ports/engine'
import { upscaleArgs } from './args'

/** Runs a command to the end. Injected so the adapter is tested without the binary. */
export type CommandRunner = (binary: string, args: string[], signal: AbortSignal) => Promise<{ code: number | null; output: string }>

export const spawnRunner: CommandRunner = (binary, args, signal) =>
  new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    const collect = (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(-4000)
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)
    const onAbort = () => child.kill('SIGKILL')
    signal.addEventListener('abort', onAbort, { once: true })
    child.once('error', (err) => {
      signal.removeEventListener('abort', onAbort)
      reject(err)
    })
    child.once('exit', (code) => {
      signal.removeEventListener('abort', onAbort)
      resolve({ code, output })
    })
  })

export interface SdUpscalerOptions {
  /** Absolute path of `sd-cli`, or null when it is not installed. */
  resolveBinary: () => string | null
  run?: CommandRunner
  tmpDir?: string
}

/**
 * `ImageUpscalerPort` with a one-shot `sd-cli -M upscale` run. An upscaler is a small network
 * that finishes in seconds, so there is nothing to keep warm: the process starts, enlarges and
 * exits, and the memory goes back at once.
 */
export class SdCppUpscaler implements ImageUpscalerPort {
  readonly engine = 'sdcpp'
  private readonly run: CommandRunner

  constructor(private readonly options: SdUpscalerOptions) {
    this.run = options.run ?? spawnRunner
  }

  async upscale(input: UpscaleInput): Promise<EngineImage> {
    if (input.signal.aborted) throw new ImageEngineError('cancelled', 'cancelled')
    const binary = this.options.resolveBinary()
    if (!binary) {
      throw new ImageEngineError(
        'engine-unavailable',
        'the image engine (sd-cli) is not installed; set ORBIT_SD_BIN_DIR or place it in <userData>/image-gen/bin',
      )
    }

    const dir = await fsp.mkdtemp(path.join(this.options.tmpDir ?? os.tmpdir(), 'orbit-upscale-'))
    try {
      const source = path.join(dir, 'in.png')
      const target = path.join(dir, 'out.png')
      await fsp.writeFile(source, input.png)
      input.onProgress({ stage: 'upscaling' })

      const result = await this.run(binary, upscaleArgs(input.model, input.paths, source, target), input.signal)
      if (input.signal.aborted) throw new ImageEngineError('cancelled', 'cancelled')
      if (result.code !== 0) {
        throw new ImageEngineError('engine-failed', `the upscaler failed (exit ${result.code}):\n${result.output.split('\n').slice(-8).join('\n')}`)
      }
      let png: Uint8Array
      try {
        png = new Uint8Array(await fsp.readFile(target))
      } catch {
        throw new ImageEngineError('engine-failed', `the upscaler finished without writing an image:\n${result.output.split('\n').slice(-8).join('\n')}`)
      }
      return { png }
    } finally {
      await fsp.rm(dir, { recursive: true, force: true })
    }
  }

  async release(): Promise<void> {
    // Nothing stays running between calls.
  }
}
