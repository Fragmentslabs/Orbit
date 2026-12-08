import { generateText, type LanguageModel } from 'ai'
import { findCatalogModel, type Catalog, type CatalogModel } from '@shared/chat'
import { getAppSettings } from '../app-settings'
import { listCredentialProviders } from '../auth'
import { getMergedCatalog } from '../catalog'
import { resolveModel } from '../providers'
import { buildProviderOptions } from '../reasoning'
import type { SendMessageInput } from '@shared/chat'
import type { PolishModelCaller } from './polish'

/**
 * Model adapter of the dictation polish: its own setting (`dictationPolishModel`), separate from
 * the auxiliary model of titles and compaction; without it, the cheapest fast text model of a connected
 * provider. Without an auxiliary model ("same as the chat"), the model of the chat the
 * dictation is for, as the renderer reports it; without that, the cheapest one.
 */

export interface ModelChoice {
  providerId: string
  modelId: string
  /** The auxiliary model the user picked in the settings (not found in the catalog). */
  fromSettings?: boolean
}

const MIN_CONTEXT = 8_000

/** Embedding, speech, image and moderation models cannot clean a text: only chat models count. */
const NON_CHAT_ID = /embed|whisper|tts|speech|transcri|moderation|rerank|dall-e|imagen|image/i

function isCandidate(model: CatalogModel, modelId: string): boolean {
  if (NON_CHAT_ID.test(modelId) || NON_CHAT_ID.test(model.name ?? '')) return false
  if (model.reasoning) return false // thinking models blow the timeout
  if (model.status === 'deprecated') return false
  if (model.modalities?.output && !model.modalities.output.includes('text')) return false
  if ((model.limit?.context ?? 0) < MIN_CONTEXT) return false
  return typeof model.cost?.input === 'number' && typeof model.cost.output === 'number'
}

/** Pure: the cheapest text model among the connected providers, or null. */
export function pickCheapestModel(catalog: Catalog, connected: ReadonlySet<string>): ModelChoice | null {
  let best: { choice: ModelChoice; price: number } | null = null
  for (const provider of Object.values(catalog)) {
    if (!connected.has(provider.id)) continue
    for (const [modelId, model] of Object.entries(provider.models)) {
      if (!isCandidate(model, modelId)) continue
      const price = (model.cost?.input ?? 0) + (model.cost?.output ?? 0)
      if (!best || price < best.price) best = { choice: { providerId: provider.id, modelId }, price }
    }
  }
  return best?.choice ?? null
}

async function connectedProviders(catalog: Catalog): Promise<Set<string>> {
  const connected = new Set(await listCredentialProviders())
  for (const provider of Object.values(catalog)) {
    if (provider.hasKey || provider.env.some((name) => process.env[name])) connected.add(provider.id)
  }
  return connected
}

async function chooseModel(chatModel?: ModelChoice): Promise<ModelChoice | null> {
  const catalog = await getMergedCatalog()
  const { dictationPolishModel: chosen } = getAppSettings()
  if (chosen) {
    const found = findCatalogModel(catalog, chosen.providerId, chosen.modelId)
    if (found) return { providerId: chosen.providerId, modelId: found.modelId }
    // Chosen by the user but missing from the catalog (free or custom routes): still the one
    // they asked for. A failure falls back to the cheapest in the caller.
    return { providerId: chosen.providerId, modelId: chosen.modelId, fromSettings: true }
  }
  // No dedicated model chosen ("same as the chat"): the model of the conversation the dictation is for.
  if (chatModel) return { ...chatModel, fromSettings: true }
  return pickCheapestModel(catalog, await connectedProviders(catalog))
}

export const callPolishModel = (chatModel?: ModelChoice): PolishModelCaller => async ({ system, prompt, signal, maxOutputTokens }) => {
  let choice = await chooseModel(chatModel)
  if (!choice) return null
  let model: LanguageModel
  try {
    model = await resolveModel(choice.providerId, choice.modelId, { sessionId: 'voice-polish' })
  } catch (err) {
    if (!choice.fromSettings) throw err
    const catalog = await getMergedCatalog()
    choice = pickCheapestModel(catalog, await connectedProviders(catalog))
    if (!choice) return null
    model = await resolveModel(choice.providerId, choice.modelId, { sessionId: 'voice-polish' })
  }
  // Reasoning is off unless the user turned it on for the chosen polish model in Preferences.
  const { dictationPolishReasoning: reasoning, dictationPolishModel: chosen } = getAppSettings()
  const reasoningOn =
    reasoning?.enabled && chosen && chosen.providerId === choice.providerId && chosen.modelId === choice.modelId
  const providerOptions = reasoningOn
    ? await buildProviderOptions({
        sessionId: 'voice-polish',
        text: '',
        providerId: choice.providerId,
        modelId: choice.modelId,
        mode: 'chat',
        options: { reasoning },
      } satisfies SendMessageInput)
    : undefined
  const startedAt = Date.now()
  const { text, finishReason } = await generateText({
    model,
    providerOptions,
    system,
    prompt,
    temperature: 0,
    maxOutputTokens,
    abortSignal: signal,
    maxRetries: 0,
  })
  console.log(`[voice:polish] ${choice.providerId}/${choice.modelId} answered in ${Date.now() - startedAt} ms`)
  if (!text.trim()) {
    console.warn(`[voice:polish] ${choice.providerId}/${choice.modelId} returned no text (finish reason: ${finishReason})`)
  }
  return text
}
