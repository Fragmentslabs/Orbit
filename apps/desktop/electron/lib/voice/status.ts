import type {
  VoiceModelInfo,
  VoiceModelState,
  VoiceModelStatus,
  VoiceStatusSnapshot,
} from "@shared/voice"
import { TTS_MODEL_ID, VOICE_MODELS } from "./manifest"
import { isDownloading, isModelDownloaded, progressOf, receivedBytes } from "./download"
import { MAGPIE_MODEL_ID, OMNIVOICE_MODEL_ID } from "@shared/voice"
import { parakeetPreparePhase } from "./models-store"
import { magpiePrepared, magpiePreparePhase } from "./magpie"
import { omnivoicePrepared, omnivoicePreparePhase } from "./omnivoice"
import { modelTtsStatus } from "./model-tts"
import { sttEngineStatus, sttModelInstalled } from "./stt"
import { enginePresent } from "./tts"
import { t } from "../i18n"

/**
 * The SINGLE source of truth for "usable".
 *
 * There used to be two views disagreeing: the downloader called it "installed" as soon as
 * the bytes reached the disk, while the engine only considers ready what it
 * can RUN (the Parakeet package extracted and with the Silero VAD). The UI badge came
 * from one and the reason text from the other — "Not installed" next to "the
 * package is downloaded".
 *
 * Here both things come out of the SAME snapshot, per model:
 *   - `downloaded`: bytes complete and checked on disk (only the downloader knows);
 *   - `installed` : the engine can use it now (only the engine knows).
 * A model downloaded and not yet prepared (Parakeet without its VAD) stays `downloaded: true`,
 * `installed: false`, `state: "downloaded"` — honest and unambiguous.
 */

/** One-sentence reason for the downloaded package that is not usable yet. */

/** Honest snapshot of a model: the badge and the reason come out of here. */
export async function voiceModelStatus(model: VoiceModelInfo): Promise<VoiceModelStatus> {
  const total = model.bytes
  const received = await receivedBytes(model.id)
  const downloaded = await isModelDownloaded(model.id)
  const prepare = model.prepare === true
  // Only Parakeet has a preparation step; for the others `installed` = `downloaded`.
  const isMagpie = model.id === MAGPIE_MODEL_ID
  const isOmnivoice = model.id === OMNIVOICE_MODEL_ID
  const preparing = !prepare
    ? { phase: "idle" as const, error: null }
    : isMagpie
      ? magpiePreparePhase()
      : isOmnivoice
        ? omnivoicePreparePhase()
        : parakeetPreparePhase()
  const installed = downloaded && (!prepare || (isMagpie ? magpiePrepared() : isOmnivoice ? omnivoicePrepared() : sttModelInstalled(model.id)))

  let state: VoiceModelState
  let reason: string | undefined
  let error: string | undefined

  if (installed) {
    state = "ready"
  } else if (isDownloading(model.id)) {
    state = "downloading"
    reason = await t("voice.status.downloading")
  } else if (prepare && downloaded && preparing.phase === "preparing") {
    state = "preparing"
    reason = await t(isMagpie ? "voice.status.preparingMagpie" : isOmnivoice ? "voice.status.preparingOmnivoice" : "voice.status.preparing")
  } else if (prepare && downloaded && preparing.phase === "error") {
    state = "error"
    error = preparing.error ?? (await t("voice.status.prepareFailed"))
    reason = error
  } else if (downloaded) {
    // Only the models with a preparation step (Parakeet, Magpie) get here: downloaded, not prepared.
    state = "downloaded"
    reason = prepare ? await t(isMagpie ? "voice.status.notPreparedMagpie" : isOmnivoice ? "voice.status.notPreparedOmnivoice" : "voice.status.notPrepared") : undefined
  } else {
    const failure = progressOf(model.id)?.error
    if (failure) {
      state = "error"
      error = failure
      reason = failure
    } else if (received > 0) {
      state = "partial"
      reason = await t("voice.status.partial", { received, total })
    } else {
      state = "absent"
      reason = await t("voice.status.absent")
    }
  }

  return { downloaded, installed, ready: installed, state, received, total, reason, error }
}

/** The full snapshot that `voice:status` (and `voice:status-changed`) publishes. */
export async function voiceStatusSnapshot(): Promise<VoiceStatusSnapshot> {
  const models: Record<string, VoiceModelStatus> = {}
  for (const model of VOICE_MODELS) models[model.id] = await voiceModelStatus(model)
  const tts = models[TTS_MODEL_ID]
  return {
    models,
    engines: await sttEngineStatus(),
    // Usable NOW = Supertonic model present and valid AND the engine in the build.
    ttsReady: tts?.installed === true && enginePresent(),
    // The optional Magpie voice: files + runtime + one real synthesis already done on this machine.
    magpieReady: models[MAGPIE_MODEL_ID]?.installed === true,
    // TEMPORARY: the OmniVoice test voice (files + runtime + reference clips).
    omnivoiceReady: models[OMNIVOICE_MODEL_ID]?.installed === true,
    // The "Voice model" priority does not depend on the local disk: what answers whether
    // the provider route exists is the provider's own snapshot. Without it, the
    // pipeline uses the local engine and the UI explains why (see the voice screen).
    modelTts: await modelTtsStatus(),
  }
}

/**
 * ids with the complete bytes on disk — it feeds the "not downloaded yet" warning of
 * `voice:hardware`. It is "downloaded" on purpose: Parakeet already counts as soon as its
 * files arrive, because the preparation is automatic.
 */
export async function downloadedModelIds(): Promise<string[]> {
  const ids: string[] = []
  for (const model of VOICE_MODELS) {
    if (await isModelDownloaded(model.id)) ids.push(model.id)
  }
  return ids
}
