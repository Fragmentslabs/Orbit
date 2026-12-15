import { spawn, type ChildProcess } from "node:child_process"
import fsp from "node:fs/promises"
import net from "node:net"
import path from "node:path"
import type { TtsChunk, TtsSpeakOptions, TtsSpeakResult } from "../tts"
import { OMNIVOICE_VOICES, type OmnivoiceVoice } from "@shared/voice"
import { splitFirstShort } from "../magpie/engine"
import { stretchPcm16 } from "../magpie/time-stretch"
import { OMNIVOICE_MS_PER_CHAR, OMNIVOICE_SAMPLE_RATE, OMNIVOICE_VOICE_REFS, omnivoiceLanguage } from "./constants"
import { omnivoicePrepared } from "./prepare"
import { omnivoiceBinaryPath, omnivoiceCodecPath, omnivoiceModelPath, omnivoiceVoicePath } from "./runtime"

/**
 * The OmniVoice engine (TEMPORARY, see ./constants): `tts-server` as a HELPER PROCESS on a loopback
 * port, the same shape as the Magpie engine. It keeps the model warm and shuts itself down after a
 * quiet period.
 *
 * The two reference clips are registered as named voices when the server starts, so every request
 * only names the voice. The text is cut into sentences and each one is its own request, delivered
 * as a chunk when ready. The model sometimes produces a clip far too long or too short for its
 * text; that is detected by duration and the sentence is generated again with another seed.
 */

const IDLE_SHUTDOWN_MS = 5 * 60_000
const READY_TIMEOUT_MS = 120_000
const REQUEST_TIMEOUT_MS = 120_000
const LOG_LINES = 40
const MAX_RETRIES = 2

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
  console.log(`[omnivoice] ${text}`)
}

export function omnivoiceLog(): string[] {
  return [...logLines]
}

export function omnivoiceRunning(): boolean {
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
    if (active === 0) shutdownOmnivoice()
  }, IDLE_SHUTDOWN_MS)
  idleTimer.unref?.()
}

async function post(route: string, body: unknown, signal: AbortSignal): Promise<Buffer> {
  const res = await fetch(`http://127.0.0.1:${port}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) throw new Error(`the OmniVoice engine answered ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return Buffer.from(await res.arrayBuffer())
}

async function startEngine(): Promise<void> {
  if (child && port) return
  if (starting) return starting
  starting = (async () => {
    const binary = omnivoiceBinaryPath()
    if (!binary || !omnivoicePrepared()) throw new Error("the OmniVoice voice is not installed (Settings → Voice)")
    port = await freePort()
    const proc = spawn(
      binary,
      ["--model", omnivoiceModelPath(), "--codec", omnivoiceCodecPath(), "--host", "127.0.0.1", "--port", String(port), "--lang", "Portuguese"],
      // The libraries sit beside the binary; the path baked into a development build may not exist.
      { env: { ...process.env, DYLD_LIBRARY_PATH: path.dirname(binary), LD_LIBRARY_PATH: path.dirname(binary) }, stdio: ["ignore", "pipe", "pipe"] },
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

    const deadline = Date.now() + READY_TIMEOUT_MS
    for (;;) {
      if (!child || child !== proc) throw new Error("the OmniVoice engine exited while starting")
      if (Date.now() > deadline) {
        shutdownOmnivoice()
        throw new Error(`the OmniVoice engine was not ready in ${Math.round(READY_TIMEOUT_MS / 1000)}s`)
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`)
        if (res.ok) break
      } catch {
        // not listening yet
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }

    const setup = new AbortController()
    const setupTimer = setTimeout(() => setup.abort(), REQUEST_TIMEOUT_MS)
    try {
      for (const voice of OMNIVOICE_VOICES) {
        const wav = await fsp.readFile(omnivoiceVoicePath(voice))
        await post("/v1/audio/voices", { name: voice, ref_text: OMNIVOICE_VOICE_REFS[voice].text, wav_b64: wav.toString("base64") }, setup.signal)
      }
      // One warm-up synthesis: the first request compiles the GPU kernels.
      await post("/v1/audio/speech", { input: "Olá.", voice: "female", language: "Portuguese", response_format: "pcm" }, setup.signal)
    } finally {
      clearTimeout(setupTimer)
    }
  })().finally(() => {
    starting = null
  })
  return starting
}

/**
 * Brings the engine up ahead of the first sentence (the spawn, the model load and the GPU warm-up
 * take seconds). Never throws: a failure here only means the first sentence pays the cost.
 */
export async function warmOmnivoice(): Promise<void> {
  if (!omnivoicePrepared()) return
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

function voiceFor(voice: string | undefined): OmnivoiceVoice {
  return OMNIVOICE_VOICES.find((name) => name === voice) ?? "female"
}

/** Can OmniVoice speak this language? The caller falls back to another engine when it cannot. */
export function omnivoiceSupportsLanguage(lang: string | undefined): boolean {
  return omnivoiceLanguage(lang) !== null
}

/** Is `audioMs` a believable duration for `text`? Used to spot a bad generation. */
export function plausibleDuration(text: string, audioMs: number): boolean {
  const expected = Math.max(600, text.length * OMNIVOICE_MS_PER_CHAR)
  return audioMs >= expected * 0.4 && audioMs <= expected * 2.5
}

/**
 * Synthesises `text` and delivers the audio in chunks (same contract as `speak` in `../tts`).
 * `options.voice` is one of `OMNIVOICE_VOICES`; `options.lang` is an Orbit code such as `pt`.
 */
export async function speakOmnivoice(
  text: string,
  options: TtsSpeakOptions,
  onChunk: (chunk: TtsChunk) => void,
  signal?: AbortSignal,
): Promise<TtsSpeakResult> {
  const spoken = String(text ?? "").trim()
  if (!spoken) throw new Error("nothing to synthesize: the text is empty")
  const language = omnivoiceLanguage(options.lang)
  if (!language) throw new Error(`OmniVoice does not speak "${options.lang ?? ""}"`)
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
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS * pieces.length * (MAX_RETRIES + 1))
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
        let natural: Buffer = Buffer.alloc(0)
        for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
          natural = await post(
            "/v1/audio/speech",
            { input: pieces[i], voice: voiceFor(options.voice), language, response_format: "pcm", ...(attempt > 0 ? { seed: Math.floor(Math.random() * 2 ** 31) } : {}) },
            controller.signal,
          )
          const naturalMs = (natural.length / 2 / OMNIVOICE_SAMPLE_RATE) * 1000
          if (plausibleDuration(pieces[i], naturalMs)) break
          pushLog(`implausible clip (${Math.round(naturalMs)} ms for ${pieces[i].length} chars), attempt ${attempt + 1}`)
        }
        const pcm = stretchPcm16(natural, options.speed ?? 1)
        const pieceSynth = Date.now() - t0
        const pieceAudio = Math.round((pcm.length / 2 / OMNIVOICE_SAMPLE_RATE) * 1000)
        synthMs += pieceSynth
        audioMs += pieceAudio
        onChunk({
          id: "omnivoice",
          i,
          n: pieces.length,
          text: pieces[i],
          sr: OMNIVOICE_SAMPLE_RATE,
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

/** Stops the engine (idle timeout, model removal, app exit). */
export function shutdownOmnivoice(): void {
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
