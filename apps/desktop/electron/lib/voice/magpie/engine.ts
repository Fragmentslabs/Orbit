import { spawn, type ChildProcess } from "node:child_process"
import net from "node:net"
import { splitForStreaming } from "../../../voice-engine/split.mjs"
import type { TtsChunk, TtsSpeakOptions, TtsSpeakResult } from "../tts"
import { MAGPIE_VOICES } from "@shared/voice"
import { MAGPIE_SAMPLE_RATE, MAGPIE_TOKENIZER_REPO, magpieLanguage } from "./constants"
import { magpieCodecPath, magpieModelPath, runtimeBinaryPath, runtimeEnv } from "./runtime"
import { magpiePrepared } from "./prepare"
import { stretchPcm16 } from "./time-stretch"

/**
 * The Magpie voice engine: `nemo-speech serve` as a HELPER PROCESS on a loopback port, the same
 * shape as `whisper-server`. It keeps the model warm between utterances and shuts itself down
 * after a quiet period, giving back ~0.7 GB of RAM.
 *
 * The runtime answers each `/v1/audio/speech` request with the COMPLETE audio of that request
 * (no streaming), so streaming is done here: the text is cut into sentences and each one is its
 * own request, delivered as a chunk as soon as it is ready — exactly what the Supertonic engine
 * does, so the player does not care which one produced the audio.
 *
 * The runtime only accepts speed 1.0, so the pace preference is applied here by stretching each
 * piece of audio without changing its pitch (see ./time-stretch).
 */

const IDLE_SHUTDOWN_MS = 5 * 60_000
const READY_TIMEOUT_MS = 120_000
const REQUEST_TIMEOUT_MS = 120_000
const LOG_LINES = 40
/** Target characters per request: the first piece is shorter so the first sound comes sooner. */
const FIRST_PIECE_CHARS = 60
const PIECE_CHARS = 140

let child: ChildProcess | null = null
let port = 0
let starting: Promise<void> | null = null
let idleTimer: NodeJS.Timeout | null = null
let active = 0
const logLines: string[] = []

function pushLog(line: string): void {
  const text = line.trimEnd()
  if (!text) return
  logLines.push(text)
  if (logLines.length > LOG_LINES) logLines.splice(0, logLines.length - LOG_LINES)
  console.log(`[magpie] ${text}`)
}

export function magpieLog(): string[] {
  return [...logLines]
}

export function magpieRunning(): boolean {
  return child !== null && port > 0
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const value = typeof address === "object" && address ? address.port : 0
      server.close(() => resolve(value))
    })
  })
}

function clearIdle(): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
}

function scheduleIdle(): void {
  clearIdle()
  if (!child || active > 0) return
  idleTimer = setTimeout(() => {
    if (active === 0) shutdownMagpie()
  }, IDLE_SHUTDOWN_MS)
  idleTimer.unref?.()
}

async function post(body: unknown, signal: AbortSignal): Promise<Buffer> {
  const res = await fetch(`http://127.0.0.1:${port}/v1/audio/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) throw new Error(`the Magpie engine answered ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return Buffer.from(await res.arrayBuffer())
}

async function startEngine(): Promise<void> {
  if (child && port) return
  if (starting) return starting
  starting = (async () => {
    const binary = runtimeBinaryPath()
    if (!binary || !magpiePrepared()) throw new Error("the Magpie voice is not installed (Settings → Voice)")
    port = await freePort()
    const proc = spawn(
      binary,
      [
        "serve",
        "--host", "127.0.0.1",
        "--port", String(port),
        "--no-ui",
        "--tts-model", magpieModelPath(),
        "--codec-model", magpieCodecPath(),
        "--tokenizer-dir", MAGPIE_TOKENIZER_REPO,
        "--device", "auto",
      ],
      { env: runtimeEnv(), stdio: ["ignore", "pipe", "pipe"] },
    )
    child = proc
    proc.stdout?.on("data", (chunk: Buffer) => pushLog(chunk.toString()))
    proc.stderr?.on("data", (chunk: Buffer) => pushLog(chunk.toString()))
    proc.on("exit", (code) => {
      if (child === proc) {
        child = null
        port = 0
      }
      clearIdle()
      pushLog(`engine exited (code ${code})`)
    })

    // Up when the model list answers; then ONE warm-up synthesis, because the very first request
    // compiles the GPU kernels and takes ~15 s — it must not be the user's first sentence.
    const deadline = Date.now() + READY_TIMEOUT_MS
    for (;;) {
      if (!child || child !== proc) throw new Error("the Magpie engine exited while starting")
      if (Date.now() > deadline) {
        shutdownMagpie()
        throw new Error(`the Magpie engine was not ready in ${Math.round(READY_TIMEOUT_MS / 1000)}s`)
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/v1/models`)
        if (res.ok) break
      } catch {
        // not listening yet
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    const warm = new AbortController()
    const warmTimer = setTimeout(() => warm.abort(), REQUEST_TIMEOUT_MS)
    try {
      await post({ input: "Olá.", voice: "Sofia", language: "pt-BR", response_format: "pcm" }, warm.signal)
    } finally {
      clearTimeout(warmTimer)
    }
  })().finally(() => {
    starting = null
  })
  return starting
}

/**
 * Brings the engine up ahead of the first sentence (spawn, model load and the ~15 s GPU kernel
 * compile). Never throws: a failure here only means the first sentence pays the cost.
 */
export async function warmMagpie(): Promise<void> {
  if (!magpiePrepared()) return
  active++
  clearIdle()
  try {
    await startEngine()
  } catch (err) {
    pushLog(`warm-up failed: ${(err as Error).message ?? String(err)}`)
  } finally {
    active--
    scheduleIdle()
  }
}

/** Speaker name the engine accepts: the requested one when it is a Magpie speaker, else Sofia. */
function speakerFor(voice: string | undefined): string {
  const wanted = (voice ?? "").toLowerCase()
  return MAGPIE_VOICES.find((name) => name.toLowerCase() === wanted) ?? "Sofia"
}

/** Can Magpie speak this language? The caller falls back to another engine when it cannot. */
export function magpieSupportsLanguage(lang: string | undefined): boolean {
  return magpieLanguage(lang) !== null
}

/**
 * Synthesises `text` and delivers the audio in chunks (same contract as `speak` in `../tts`).
 * `options.voice` is the Magpie speaker; `options.lang` is an Orbit code such as `pt`.
 */
export async function speakMagpie(
  text: string,
  options: TtsSpeakOptions,
  onChunk: (chunk: TtsChunk) => void,
  signal?: AbortSignal,
): Promise<TtsSpeakResult> {
  const spoken = String(text ?? "").trim()
  if (!spoken) throw new Error("nothing to synthesize: the text is empty")
  const language = magpieLanguage(options.lang)
  if (!language) throw new Error(`Magpie does not speak "${options.lang ?? ""}"`)
  if (signal?.aborted) return { pieces: 0, audioMs: 0, ms: 0, rtf: null, cancelled: true }

  const startedAt = Date.now()
  active++
  clearIdle()
  try {
    await startEngine()
    const pieces = splitFirstShort(spoken)
    const controller = new AbortController()
    const onAbort = () => controller.abort()
    signal?.addEventListener("abort", onAbort, { once: true })
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS * pieces.length)
    let audioMs = 0
    let synthMs = 0
    let cancelled = false
    try {
      for (let i = 0; i < pieces.length; i++) {
        if (signal?.aborted) {
          cancelled = true
          break
        }
        const t0 = Date.now()
        const natural = await post(
          { input: pieces[i], voice: speakerFor(options.voice), language, response_format: "pcm" },
          controller.signal,
        )
        const pcm = stretchPcm16(natural, options.speed ?? 1)
        const pieceSynth = Date.now() - t0
        const pieceAudio = Math.round((pcm.length / 2 / MAGPIE_SAMPLE_RATE) * 1000)
        synthMs += pieceSynth
        audioMs += pieceAudio
        onChunk({
          id: "magpie",
          i,
          n: pieces.length,
          text: pieces[i],
          sr: MAGPIE_SAMPLE_RATE,
          pcm,
          audioMs: pieceAudio,
          synthMs: pieceSynth,
          firstMs: Date.now() - startedAt,
        })
      }
    } catch (err) {
      if (signal?.aborted) cancelled = true
      else throw err
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener("abort", onAbort)
    }
    return { pieces: pieces.length, audioMs, ms: Date.now() - startedAt, rtf: audioMs > 0 ? synthMs / audioMs : null, cancelled }
  } finally {
    active--
    scheduleIdle()
  }
}

/** Pieces for streaming: a short first one (fast first sound), the rest at the normal size. */
export function splitFirstShort(text: string): string[] {
  const first = splitForStreaming(text, FIRST_PIECE_CHARS)
  if (first.length <= 1) return first
  const rest = splitForStreaming(first.slice(1).join(" "), PIECE_CHARS)
  return [first[0], ...rest]
}

/** Stops the engine (idle timeout, model removal, app exit). */
export function shutdownMagpie(): void {
  clearIdle()
  const proc = child
  if (!proc) return
  child = null
  port = 0
  try {
    proc.kill()
  } catch {
    // already gone
  }
}
