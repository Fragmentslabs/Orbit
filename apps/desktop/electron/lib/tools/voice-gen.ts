import { tool } from 'ai'
import { z } from 'zod'
import { saveAudio } from '../audio-store'
import { getVoiceEngine } from '../voice-gen'
import { listVoicesDescription, speakDescription } from '../voice-gen/tool-descriptions'
import { getSpeechToolState } from '../voice-gen/tool-state'

/**
 * Speaking with the model the person downloaded for the Lab's Voice section.
 *
 * These tools exist only while the section is on and a model is installed (`speechToolsAvailable`):
 * a chat that offered to speak without a model would only fail. They never clone: registering a
 * voice needs the declaration of the person who owns it, which only the Lab's dialog collects.
 *
 * Every audio lands in two places: the chat (a player in the reply, like `audio_generate`) and the
 * Lab's history.
 */

const SECONDS = (ms: number) => (ms / 1000).toFixed(1)

export function createVoiceGenTools(scope: { sessionId: string }) {
  const service = () => getVoiceEngine().service
  const { model, voices } = getSpeechToolState()
  if (!model) return {}
  const { speech } = model

  return {
    speak: tool({
      description: speakDescription(model, voices),
      inputSchema: z.object({
        text: z.string().min(1).max(2000).describe('The text to speak, as it should be read aloud'),
        title: z.string().optional().describe('Short title for the audio, in the language of the conversation'),
        ...(speech.clone && voices.length > 0
          ? { voice: z.string().optional().describe(`A registered voice (${voices.join(', ')}). Omit for the model's own voice`) }
          : {}),
        language: z.string().max(12).optional().describe('Language code of the text (pt, en, es...). Omit to let the model detect it'),
        seed: z.number().int().optional().describe('Repeat a result you liked, or vary it with another number'),
        ...(speech.controls.temperature
          ? { temperature: z.number().min(speech.controls.temperature.min).max(speech.controls.temperature.max).optional().describe('Lower = steadier, higher = more varied. Omit unless asked') }
          : {}),
        ...(speech.voiceDesign ? { instruct: z.string().max(300).optional().describe('Describe the voice to design, in English') } : {}),
      }),
      execute: async (input, options) => {
        const request = input as {
          text: string
          title?: string
          voice?: string
          language?: string
          seed?: number
          temperature?: number
          instruct?: string
        }
        let record
        try {
          record = await service().synthesizeAndWait(
            {
              text: request.text,
              voice: request.voice,
              language: request.language,
              seed: request.seed,
              temperature: request.temperature,
              instruct: request.instruct,
              origin: 'chat',
            },
            options?.abortSignal,
          )
        } catch (err) {
          if (options?.abortSignal?.aborted) throw err
          return `Could not speak: ${(err as Error).message}`
        }
        const wav = Buffer.from(await service().audio(record.id))
        const { url } = await saveAudio(wav, 'wav', {
          sessionId: scope.sessionId,
          name: request.title?.slice(0, 80) || request.text.slice(0, 60),
          source: 'chat',
        })
        return {
          audioUrl: url,
          title: request.title ?? '',
          durationMs: record.durationMs,
          message: `Audio made with ${model.name} (${SECONDS(record.durationMs)} s, voice "${record.voice}", seed ${record.seed}) in ${SECONDS(record.synthMs)} s. It is in your reply as a player and in the Lab → Voice history.`,
        }
      },
    }),

    list_voices: tool({
      description: listVoicesDescription(),
      inputSchema: z.object({}),
      execute: async () => {
        const all = await service().voices()
        const lines = all.map((v) => (v.kind === 'default' ? '- default: the model\'s own voice' : `- ${v.name}: cloned voice registered by the user${v.referenceSeconds ? ` (${v.referenceSeconds} s reference)` : ''}`))
        return [
          `Active model: ${model.name}.`,
          ...lines,
          speech.nonVerbalTags.length > 0 ? `Tags: ${speech.nonVerbalTags.join(' ')}` : 'Tags: none (plain text only).',
          speech.voiceDesign ? 'Voice design: yes (`instruct`).' : 'Voice design: no.',
          `Languages: ${speech.languages.join(', ')}.`,
        ].join('\n')
      },
    }),
  }
}
