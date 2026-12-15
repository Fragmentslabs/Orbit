import { existsSync } from "node:fs"
import { omnivoiceCodecPath, omnivoiceMissing, omnivoiceModelPath } from "./runtime"

/**
 * The "prepare" step of OmniVoice, after its two GGUF files are on disk. There is nothing to fetch
 * (the runtime is placed by hand, see ./constants): it only checks that the runtime and the
 * reference clips are there, so the UI can say what is missing instead of failing on the first
 * sentence. Same phase shape as Magpie's so the status code treats them alike.
 */

export type OmnivoicePreparePhase = "idle" | "preparing" | "error"

let phase: OmnivoicePreparePhase = "idle"
let failure: string | null = null
const listeners = new Set<() => void>()

export function omnivoicePreparePhase(): { phase: OmnivoicePreparePhase; error: string | null } {
  return { phase, error: failure }
}

export function onOmnivoicePhaseChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function setPhase(next: OmnivoicePreparePhase, error: string | null = null): void {
  phase = next
  failure = error
  for (const listener of listeners) listener()
}

/** Model files, runtime and reference clips are all on disk. */
export function omnivoicePrepared(): boolean {
  return omnivoiceMissing() === null && existsSync(omnivoiceModelPath()) && existsSync(omnivoiceCodecPath())
}

export async function prepareOmnivoice(): Promise<void> {
  const missing = omnivoiceMissing()
  if (missing) {
    setPhase("error", missing)
    throw new Error(missing)
  }
  setPhase("idle")
}
