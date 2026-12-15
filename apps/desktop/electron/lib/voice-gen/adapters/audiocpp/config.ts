import type { SpeechModelSpec } from '@shared/voice-gen'
import type { ResolvedSynthesis } from '../../domain/synthesis'
import type { SpeechReference } from '../../ports/speech-engine'

/**
 * What is specific to audio.cpp: the server's JSON configuration and the shape of a speech
 * request, per model family. Pure functions, so they are tested without the binary.
 */

export type AudioBackend = 'metal' | 'cpu'

/** The ids this adapter gives the models it asks the server to expose. */
export const TTS_ID = 'tts'
export const CLONE_ID = 'clon'

/** audio8_tts has a task for cloning of its own; omnivoice clones through its `tts` task. */
function hasCloneTask(family: string): boolean {
  return family === 'audio8_tts'
}

export function serverConfig(model: SpeechModelSpec, modelPath: string, port: number, backend: AudioBackend, threads: number) {
  const entries = [{ id: TTS_ID, family: model.family, path: modelPath, task: 'tts', mode: 'offline' }]
  if (hasCloneTask(model.family) && model.speech.clone) {
    entries.push({ id: CLONE_ID, family: model.family, path: modelPath, task: 'clon', mode: 'offline' })
  }
  return {
    host: '127.0.0.1',
    port,
    backend,
    device: 0,
    threads,
    // Load a task's weights on its first request: a person who never clones never pays for it.
    lazy_load: true,
    models: entries,
  }
}

/** The body of `POST /v1/audio/speech`. */
export function speechRequest(model: SpeechModelSpec, synthesis: ResolvedSynthesis, reference?: SpeechReference): Record<string, unknown> {
  const options: Record<string, unknown> = { seed: synthesis.seed }
  if (model.family === 'audio8_tts') {
    if (synthesis.temperature !== undefined) options.temperature = synthesis.temperature
    if (synthesis.topP !== undefined) options.top_p = synthesis.topP
    if (synthesis.topK !== undefined) options.top_k = synthesis.topK
    if (synthesis.maxNewTokens !== undefined) options.max_tokens = synthesis.maxNewTokens
  }
  if (model.family === 'omnivoice') {
    if (synthesis.language && synthesis.language !== 'auto') options.language = synthesis.language
    if (synthesis.instruct) options.instruct = synthesis.instruct
  }
  const body: Record<string, unknown> = {
    model: reference && hasCloneTask(model.family) ? CLONE_ID : TTS_ID,
    input: synthesis.text,
    options,
  }
  if (reference) {
    body.voice_ref = reference.path
    if (reference.transcript) body.reference_text = reference.transcript
  }
  return body
}

/** The same request with another seed (for the retry when a piece never closes its sentence). */
export function withSeed(body: Record<string, unknown>, seed: number): Record<string, unknown> {
  return { ...body, options: { ...(body.options as Record<string, unknown>), seed } }
}

/** Markers of a GPU that ran out of memory: the runtime stays in an error state until recreated. */
export const GPU_OOM_MARKERS = ['graph compute failed', 'Insufficient Memory', 'backend is in error state']

/** The model ran to its token limit without closing the sentence: another seed usually closes it. */
export const NO_EOS_MARKER = 'max_tokens'
