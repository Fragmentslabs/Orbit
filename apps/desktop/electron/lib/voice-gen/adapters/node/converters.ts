import { execFile } from 'node:child_process'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { AudioConverterPort } from '../../ports/storage'

/** Runs a command; injectable so the converters are tested without the real tools. */
export type CommandRunner = (command: string, args: string[]) => Promise<void>

export const runCommand: CommandRunner = (command, args) =>
  new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 60_000 }, (err, _stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve()))
  })

/** The reference format every speech runtime here reads: mono, 24 kHz, 16-bit WAV. */
export const REFERENCE_SAMPLE_RATE = 24000

/** Converts through a temporary folder: writes the input, runs the tool, reads the output. */
async function viaTempFiles(
  input: { bytes: Uint8Array; extension: string },
  run: (inFile: string, outFile: string) => Promise<void>,
): Promise<Uint8Array> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'orbit-voice-ref-'))
  try {
    const ext = input.extension.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'wav'
    const inFile = path.join(dir, `in.${ext}`)
    const outFile = path.join(dir, 'out.wav')
    await fsp.writeFile(inFile, input.bytes)
    await run(inFile, outFile)
    return await fsp.readFile(outFile)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

/** macOS `afconvert`: ships with the system, reads wav/mp3/m4a/aac/flac/caf, not webm/ogg. */
export class AfconvertConverter implements AudioConverterPort {
  constructor(private readonly run: CommandRunner = runCommand) {}

  toReferenceWav(input: { bytes: Uint8Array; extension: string }): Promise<Uint8Array> {
    return viaTempFiles(input, (inFile, outFile) =>
      this.run('afconvert', ['-f', 'WAVE', '-d', `LEI16@${REFERENCE_SAMPLE_RATE}`, '-c', '1', inFile, outFile]),
    )
  }
}

/** ffmpeg (the app's bundled one, or the system's): reads nearly everything, including a browser's webm recording. */
export class FfmpegConverter implements AudioConverterPort {
  constructor(
    private readonly ffmpeg: () => string | null,
    private readonly run: CommandRunner = runCommand,
  ) {}

  toReferenceWav(input: { bytes: Uint8Array; extension: string }): Promise<Uint8Array> {
    const binary = this.ffmpeg()
    if (!binary) return Promise.reject(new Error('ffmpeg is not available'))
    return viaTempFiles(input, (inFile, outFile) =>
      this.run(binary, ['-y', '-v', 'error', '-i', inFile, '-vn', '-ac', '1', '-ar', String(REFERENCE_SAMPLE_RATE), '-sample_fmt', 's16', outFile]),
    )
  }
}

/** Tries each converter in order; the error of the last one is the one reported. */
export class ChainConverter implements AudioConverterPort {
  constructor(private readonly chain: AudioConverterPort[]) {}

  async toReferenceWav(input: { bytes: Uint8Array; extension: string }): Promise<Uint8Array> {
    let last: unknown = new Error('no converter available')
    for (const converter of this.chain) {
      try {
        return await converter.toReferenceWav(input)
      } catch (err) {
        last = err
      }
    }
    throw last
  }
}
