import { spawn } from "node:child_process"
import fsp from "node:fs/promises"
import { existsSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { modelDir } from "../download"
import { sha256OfFile } from "../../model-pinning"
import { MAGPIE_CODEC_FILE, MAGPIE_MODEL_FILE, archiveFolder, runtimeArchiveFor } from "./constants"
import { MAGPIE_MODEL_ID } from "@shared/voice"

/** Folder of the Magpie package: the model, the codec, the runtime and the tokenizer cache. */
export function magpieDir(): string {
  return modelDir(MAGPIE_MODEL_ID)
}

export function magpieModelPath(): string {
  return path.join(magpieDir(), MAGPIE_MODEL_FILE)
}

export function magpieCodecPath(): string {
  return path.join(magpieDir(), MAGPIE_CODEC_FILE)
}

/**
 * Where the runtime resolves and caches the tokenizer (`NEMO_SPEECH_MODEL_DIR`).
 *
 * nemo-speech's downloader breaks when this path contains whitespace (curl rejects the URL with
 * "Bad hostname" and the partial tokenizer is left at 0 bytes) — and the dev profile userData is
 * "Orbit Dev". In that case the disposable cache goes to a space-free folder in the temp dir.
 */
export function magpieCacheDir(): string {
  const preferred = path.join(magpieDir(), "cache")
  if (!/\s/.test(preferred)) return preferred
  const fallback = path.join(os.tmpdir(), "orbit-magpie-cache")
  return /\s/.test(fallback) ? preferred : fallback
}

/** Marker written when the runtime ran a real synthesis on this machine: "ready" means this. */
export function preparedMarker(): string {
  return path.join(magpieDir(), ".prepared")
}

/** Why Magpie cannot run on this machine, or null when a runtime build exists for it. */
export function unsupportedReason(): string | null {
  return runtimeArchiveFor(process.platform, process.arch) ? null : `no nemo-speech build for ${process.platform}/${process.arch}`
}

/**
 * The `nemo-speech` binary. In order: `ORBIT_NEMO_SPEECH` (development), then the copy the
 * "prepare" step extracted into the package folder.
 */
export function runtimeBinaryPath(): string | null {
  const override = process.env.ORBIT_NEMO_SPEECH
  if (override && existsSync(override)) return override
  const archive = runtimeArchiveFor(process.platform, process.arch)
  if (!archive) return null
  const exe = process.platform === "win32" ? "nemo-speech.exe" : "nemo-speech"
  const file = path.join(magpieDir(), "runtime", archiveFolder(archive.name), "bin", exe)
  return existsSync(file) ? file : null
}

/** Environment of every runtime process: the tokenizer cache stays inside the package folder. */
export function runtimeEnv(): NodeJS.ProcessEnv {
  return { ...process.env, NEMO_SPEECH_MODEL_DIR: magpieCacheDir() }
}

/**
 * Downloads the runtime archive, checks its size and sha256, and extracts it. Idempotent: it
 * returns at once when the binary is already there.
 */
export async function ensureRuntime(signal?: AbortSignal): Promise<string> {
  const existing = runtimeBinaryPath()
  if (existing) return existing
  const archive = runtimeArchiveFor(process.platform, process.arch)
  if (!archive) throw new Error(unsupportedReason() ?? "unsupported platform")

  const root = path.join(magpieDir(), "runtime")
  await fsp.mkdir(root, { recursive: true })
  const file = path.join(root, archive.name)
  const part = `${file}.part`
  await fsp.rm(part, { force: true })

  const res = await fetch(archive.url, { signal })
  if (!res.ok || !res.body) throw new Error(`origin answered ${res.status} for ${archive.url}`)
  const data = Buffer.from(await res.arrayBuffer())
  await fsp.writeFile(part, data)
  if (data.length !== archive.bytes) {
    await fsp.rm(part, { force: true })
    throw new Error(`runtime download has ${data.length} bytes, expected ${archive.bytes}`)
  }
  const sha = await sha256OfFile(part)
  if (sha !== archive.sha256) {
    await fsp.rm(part, { force: true })
    throw new Error("runtime download is corrupted (sha256 does not match)")
  }
  await fsp.rename(part, file)

  // `tar` ships with macOS and with Windows 10+ (bsdtar also reads .zip).
  await run("tar", ["-xf", file, "-C", root])
  await fsp.rm(file, { force: true })
  const binary = runtimeBinaryPath()
  if (!binary) throw new Error("the runtime archive did not contain bin/nemo-speech")
  if (process.platform !== "win32") await fsp.chmod(binary, 0o755)
  return binary
}

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "ignore" })
    child.on("error", reject)
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${command} exited with code ${code}`))))
  })
}
