import type { VoiceModelKind } from "@shared/voice"

/**
 * Shared shapes and helpers of the voice models. The list with the actions (download, cancel,
 * remove) is `voice-model-picker.tsx`.
 */

/** Catalog row the screen shows: the `src/lib/voice-models` view plus
 *  the languages, which appear as secondary metadata (truncated). */
export interface VoiceModelRow {
  id: string
  label: string
  engine: string
  kind: VoiceModelKind
  sizeMb: number | null
  langs: string[]
  /** Not a catalog model (nothing to download or delete): always available. */
  builtIn?: boolean
  /** Secondary line that replaces the size and languages. */
  note?: string
}

/**
 * Engine state, in a single place — the badge and the text come from here, so the two
 * never contradict each other:
 *   - `ready`: it can be used now;
 *   - `preparing`: the files are on disk and only the preparation of the first
 *     use is missing (the package extraction and the Parakeet Silero VAD);
 *   - `missing`: the download is missing — or the engine does not run on this machine, and then the
 *     main process `reason` says which of the two it is.
 *
 * The main process is separating "downloaded" from "ready": when it publishes `downloaded`
 * and `ready`, those fields rule. Without them the count falls into the combination the
 * snapshot always had — `available` (a session can be opened) and `installed`
 * (nothing to prepare) —, and only whoever has both is ready.
 */
export type EnginePhase = "ready" | "preparing" | "missing"

/** What the phase reads from the engine status (it accepts the new fields, if they come). */
export interface EngineStatusLike {
  installed?: boolean
  available?: boolean
  ready?: boolean
  downloaded?: boolean
  reason?: string
}

export function enginePhase(engine: EngineStatusLike | null | undefined, modelDownloaded: boolean): EnginePhase {
  if (!engine) return modelDownloaded ? "preparing" : "missing"
  const downloaded =
    typeof engine.downloaded === "boolean"
      ? engine.downloaded
      : engine.installed === true || engine.available === true || modelDownloaded
  const ready =
    typeof engine.ready === "boolean" ? engine.ready : engine.available === true && engine.installed === true
  if (ready) return "ready"
  // An engine that does not run on this machine (whisper without `whisper-server`, sherpa that
  // did not load) has no preparation to offer: the "Prepare now" became a
  // button with no effect. It stays "missing", and the badge/reason say why.
  if (engine.available === false) return "missing"
  // With the bytes on disk it is no longer "missing": what is missing is the PREPARATION (extraction
  // of the package and VAD) — or the engine does not run on this machine, and then the `reason` says
  // exactly that. Calling "not installed" what is downloaded was the bug.
  if (downloaded) return "preparing"
  return "missing"
}

/**
 * Short name for the selector: the catalog labels are whole sentences
 * ("Whisper large-v3-turbo (whisper.cpp) — 574 MB, …"). What identifies the
 * model stays; the full label goes in the control's `title`.
 */
export function shortModelName(label: string, id: string): string {
  const head = (label || "").split("—")[0]?.replace(/\([^)]*\)\s*$/, "").trim() ?? ""
  return head || id
}
