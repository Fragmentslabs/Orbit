import { spawn } from "node:child_process"
import fsp from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "node:path"
import { MAGPIE_TOKENIZER_REPO } from "./constants"
import {
  ensureRuntime,
  magpieCacheDir,
  magpieCodecPath,
  magpieDir,
  magpieModelPath,
  preparedMarker,
  runtimeBinaryPath,
  runtimeEnv,
  unsupportedReason,
} from "./runtime"

/**
 * The "prepare" step of Magpie, after its two GGUF files are on disk:
 *   1. downloads the `nemo-speech` runtime (checked by size and sha256);
 *   2. runs ONE real synthesis, which makes the runtime fetch the tokenizer (~20 MB) and proves
 *      the whole chain works on this machine before the UI calls it "ready".
 * Same shape as Parakeet's Silero VAD step: a phase the status snapshot can show.
 */

export type MagpiePreparePhase = "idle" | "preparing" | "error"

const PREPARE_TIMEOUT_MS = 5 * 60_000

let phase: MagpiePreparePhase = "idle"
let failure: string | null = null
let inflight: Promise<void> | null = null
const listeners = new Set<() => void>()

export function magpiePreparePhase(): { phase: MagpiePreparePhase; error: string | null } {
  return { phase, error: failure }
}

/** Notifies when the phase changes (the main uses it to re-publish the voice status). */
export function onMagpiePhaseChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function setPhase(next: MagpiePreparePhase, error: string | null = null): void {
  phase = next
  failure = error
  for (const listener of listeners) listener()
}

/** Runtime on disk AND a real synthesis already succeeded here. */
export function magpiePrepared(): boolean {
  return unsupportedReason() === null && runtimeBinaryPath() !== null && existsSync(preparedMarker())
}

/** Prepares Magpie. Concurrent calls share one run; a failure is recorded in the phase. */
export function prepareMagpie(): Promise<void> {
  if (magpiePrepared()) return Promise.resolve()
  if (inflight) return inflight
  inflight = (async () => {
    setPhase("preparing")
    try {
      const reason = unsupportedReason()
      if (reason) throw new Error(reason)
      if (!existsSync(magpieModelPath()) || !existsSync(magpieCodecPath())) {
        throw new Error("the Magpie model files are not on disk yet")
      }
      const binary = await ensureRuntime()
      await fsp.mkdir(magpieCacheDir(), { recursive: true })
      try {
        await smokeSynthesis(binary)
      } catch (err) {
        // An interrupted earlier run leaves a stale `.partial` tokenizer in the cache and
        // nemo-speech refuses to resume it ("downloaded tokenizer archive range has the wrong
        // size"). The cache is disposable: wipe it and try the synthesis once more.
        console.warn("[voice] Magpie smoke synthesis failed, clearing the tokenizer cache and retrying:", (err as Error).message ?? err)
        await fsp.rm(magpieCacheDir(), { recursive: true, force: true })
        await fsp.mkdir(magpieCacheDir(), { recursive: true })
        await smokeSynthesis(binary)
      }
      await fsp.writeFile(preparedMarker(), new Date().toISOString())
      setPhase("idle")
    } catch (err) {
      setPhase("error", (err as Error).message ?? String(err))
      throw err
    }
  })().finally(() => {
    inflight = null
  })
  return inflight
}

/** One short synthesis with the CLI: fetches the tokenizer and checks the audio came out. */
async function smokeSynthesis(binary: string): Promise<void> {
  const out = path.join(magpieDir(), ".smoke.wav")
  await fsp.rm(out, { force: true })
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      binary,
      [
        "synthesize", "Olá.",
        "--magpie-model", magpieModelPath(),
        "--codec-model", magpieCodecPath(),
        "--tokenizer-dir", MAGPIE_TOKENIZER_REPO,
        "--language", "pt-BR",
        "--voice", "Sofia",
        "--device", "auto",
        "-o", out,
        "--force",
      ],
      { env: runtimeEnv(), stdio: ["ignore", "ignore", "pipe"] },
    )
    let stderr = ""
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2000)
    })
    const timer = setTimeout(() => child.kill(), PREPARE_TIMEOUT_MS)
    child.on("error", (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on("exit", (code) => {
      clearTimeout(timer)
      code === 0 ? resolve() : reject(new Error(`nemo-speech exited with code ${code}: ${stderr.trim().split("\n").pop() ?? ""}`))
    })
  })
  const stat = await fsp.stat(out).catch(() => null)
  await fsp.rm(out, { force: true })
  if (!stat || stat.size < 1000) throw new Error("the test synthesis produced no audio")
}
