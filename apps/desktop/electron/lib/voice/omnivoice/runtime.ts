import { existsSync } from "node:fs"
import path from "node:path"
import { modelDir } from "../download"
import { OMNIVOICE_MODEL_ID, type OmnivoiceVoice } from "@shared/voice"
import { OMNIVOICE_CODEC_FILE, OMNIVOICE_MODEL_FILE, OMNIVOICE_VOICE_REFS } from "./constants"

/** Folder of the OmniVoice package: the model, the codec, the runtime and the reference clips. */
export function omnivoiceDir(): string {
  return modelDir(OMNIVOICE_MODEL_ID)
}

export function omnivoiceModelPath(): string {
  return path.join(omnivoiceDir(), OMNIVOICE_MODEL_FILE)
}

export function omnivoiceCodecPath(): string {
  return path.join(omnivoiceDir(), OMNIVOICE_CODEC_FILE)
}

export function omnivoiceVoicePath(voice: OmnivoiceVoice): string {
  return path.join(omnivoiceDir(), "voices", OMNIVOICE_VOICE_REFS[voice].file)
}

const EXE = process.platform === "win32" ? "tts-server.exe" : "tts-server"

/**
 * The `tts-server` binary: `ORBIT_OMNIVOICE_RUNTIME` (a file, or a folder that holds it), then
 * `<package>/runtime/`. Null when it is not there: this runtime is not downloaded by the app.
 */
export function omnivoiceBinaryPath(): string | null {
  const candidates: string[] = []
  const override = process.env.ORBIT_OMNIVOICE_RUNTIME
  if (override) candidates.push(override, path.join(override, EXE))
  candidates.push(path.join(omnivoiceDir(), "runtime", EXE))
  return candidates.find((file) => existsSync(file) && !file.endsWith(path.sep)) ?? null
}

/** Why the voice cannot start, or null when the runtime and both reference clips are on disk. */
export function omnivoiceMissing(): string | null {
  if (!omnivoiceBinaryPath()) return `the OmniVoice runtime (${EXE}) was not found in ${path.join(omnivoiceDir(), "runtime")}`
  for (const voice of Object.keys(OMNIVOICE_VOICE_REFS) as OmnivoiceVoice[]) {
    if (!existsSync(omnivoiceVoicePath(voice))) return `the reference clip ${OMNIVOICE_VOICE_REFS[voice].file} is missing`
  }
  return null
}
