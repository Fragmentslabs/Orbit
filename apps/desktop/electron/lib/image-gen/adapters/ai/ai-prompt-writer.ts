import { generateText } from 'ai'
import { getProvider, modelSupportsVision } from '../../../catalog'
import { resolveModel } from '../../../providers'
import type { PromptWriterPort } from '../../ports/prompt-writer'

const TIMEOUT_MS = 60_000
const DEFAULT_TEMPERATURE = 0.6

/**
 * The prompt writer on top of the chat models Orbit already has: whichever provider and model
 * the person chose, resolved the way the chat resolves it. One turn with its own system
 * prompt and no history, so nothing else the person talks about leaks into the prompt.
 */
export async function createAiPromptWriter(selection: { providerId: string; modelId: string }): Promise<PromptWriterPort> {
  const provider = await getProvider(selection.providerId)
  const vision = modelSupportsVision(provider, selection.modelId)
  return {
    vision,
    async write({ system, user, images, temperature, signal }) {
      const model = await resolveModel(selection.providerId, selection.modelId)
      const timeout = AbortSignal.timeout(TIMEOUT_MS)
      const { text } = await generateText({
        model,
        system,
        temperature: temperature ?? DEFAULT_TEMPERATURE,
        maxOutputTokens: 400,
        messages: [
          {
            role: 'user',
            content: [
              ...images.map((data) => ({ type: 'file' as const, data, mediaType: 'image/png' })),
              { type: 'text' as const, text: user },
            ],
          },
        ],
        abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
      return text
    },
  }
}
