import { checkPolished } from './polish-guard'
import { buildPolishPrompt } from './polish-prompt'

/**
 * Dictation polish: runs the raw transcript through a small model that removes fillers,
 * fixes punctuation and resolves self-corrections. It FAILS OPEN: any problem (no model,
 * timeout, error, guard rejection) returns the raw text unchanged, so a dictation is
 * never lost or delayed beyond the timeout.
 */

/** Shorter utterances gain nothing from a model round trip. */
export const MIN_POLISH_WORDS = 6
export const POLISH_TIMEOUT_MS = 20_000
/** Longer transcripts are left alone: the guard's length ratio and the cost both degrade. */
export const MAX_POLISH_CHARS = 6000

export interface PolishRequest {
  system: string
  prompt: string
  signal: AbortSignal
  /** Output ceiling, proportional to the input. */
  maxOutputTokens: number
}

/**
 * Port to the model. Resolves to the model's text, or to null when no model is
 * available. The adapter lives in polish-model.ts.
 */
export type PolishModelCaller = (request: PolishRequest) => Promise<string | null>

export interface PolishOptions {
  language?: string
  vocabulary?: readonly string[]
  signal?: AbortSignal
  timeoutMs?: number
}

export interface PolishResult {
  text: string
  polished: boolean
  original: string
}

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

function withTimeout<T>(work: Promise<T>, ms: number, controller: AbortController): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort()
      reject(new Error('polish-timeout'))
    }, ms)
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      },
    )
  })
}

export async function polishDictation(
  text: string,
  options: PolishOptions,
  callModel: PolishModelCaller,
): Promise<PolishResult> {
  const original = text
  const raw = (): PolishResult => ({ text: original, polished: false, original })
  const trimmed = text.trim()
  if (countWords(trimmed) < MIN_POLISH_WORDS || trimmed.length > MAX_POLISH_CHARS) return raw()
  if (options.signal?.aborted) return raw()

  const controller = new AbortController()
  const onAbort = () => controller.abort()
  options.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const { system, prompt } = buildPolishPrompt(trimmed, {
      language: options.language,
      vocabulary: options.vocabulary,
    })
    const answer = await withTimeout(
      callModel({
        system,
        prompt,
        signal: controller.signal,
        // Generous on purpose: a model that thinks first spends part of the budget before the
        // first word of the answer, and an empty reply is worse than a long ceiling.
        maxOutputTokens: Math.min(4096, trimmed.length + 768),
      }),
      options.timeoutMs ?? POLISH_TIMEOUT_MS,
      controller,
    )
    if (answer === null) return raw()
    const verdict = checkPolished(trimmed, answer)
    if (!verdict.ok) {
      console.warn(`[voice:polish] model output rejected (${verdict.reason}); keeping the raw text`)
      return raw()
    }
    return { text: verdict.text, polished: verdict.text !== trimmed, original }
  } catch (error) {
    console.warn('[voice:polish] failed, keeping the raw text:', error instanceof Error ? error.message : error)
    return raw()
  } finally {
    options.signal?.removeEventListener('abort', onAbort)
  }
}
