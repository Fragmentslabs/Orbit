import type { ImageModelSpec, ImprovePromptRequest } from '@shared/image-gen'
import { ImageEngineError } from '../domain/errors'

/**
 * The rules the chat model follows when it writes for an image model. One turn, no history:
 * the writer needs to know how THIS image model likes its prompts, not anything else.
 */

const COMMON = `You write prompts for a local image-generation model. The person writes in any language; you always answer in English.
Keep everything the person asked for (subjects, counts, colours, names, mood) and never add unrelated subjects. If the person refers to numbered pictures ("image 1", "image 2"), keep those references exactly as written. Do not explain. Output ONLY the finished prompt: no quotes, no labels, no preface, no markdown.`

const NATURAL = `Write it as one to three flowing sentences: the subject first, then the setting, light, composition and medium. Be concrete and visual; avoid vague praise like "beautiful" or "masterpiece".`

const KEYWORDS = `Write it as comma-separated phrases, at most 45 words: subject, setting, light, medium, then a few quality tags (for example "highly detailed, sharp focus"). Short phrases, no full sentences.`

const EDIT_INSTRUCT = `You write the instruction for an image-editing model that receives the picture and ONE instruction.
Write one or two short imperative sentences that describe ONLY the change ("Make the scarf red.", "Remove the person on the left.", "Add a small wooden boat on the lake."). Name the object precisely and say where it is, using the picture when you can see it. Add "Keep everything else unchanged." when it helps. Output ONLY the instruction.`

const EDIT_DESCRIBE = `The picture will be the starting point and the model redraws it from your description, so describe the WHOLE picture as it should look after the change: keep what was there and state the change clearly.`

const EXPAND = `The picture was enlarged and the model fills the new border. Describe, in one or two sentences, what should appear in the new area so it continues the existing scene naturally (same place, light and style). If the person gave no direction, simply continue what is there.`

/**
 * Leanings handed out one per picture when several are made from the same words. The writer has
 * no memory between turns (each picture is its own request), so the spread has to come from here.
 */
const VARIATION_LEANINGS = [
  'a close, intimate framing',
  'a wide establishing view with the subject smaller in the scene',
  'a low camera angle looking up',
  'warm low sunlight, long soft shadows',
  'a moody, overcast or dusky atmosphere',
  'a candid moment of action rather than a pose',
  'a high angle or top-down view',
  'a centred, symmetrical composition with a clean background',
]

export function leaningFor(index: number): string {
  return VARIATION_LEANINGS[((index % VARIATION_LEANINGS.length) + VARIATION_LEANINGS.length) % VARIATION_LEANINGS.length]
}

/** More adventurous wording when the same request is written several times. */
export function temperatureFor(request: Pick<ImprovePromptRequest, 'mode' | 'variation'>): number {
  return request.mode === 'generate' && request.variation && request.variation.total > 1 ? 0.95 : 0.6
}

export function systemPromptFor(spec: ImageModelSpec, request: Pick<ImprovePromptRequest, 'mode'>): string {
  const style = spec.generator?.promptStyle ?? 'natural'
  const kind = style === 'keywords' ? KEYWORDS : NATURAL
  if (request.mode === 'generate') return `${COMMON}\n\n${kind}`
  const instruct = spec.generator?.edit?.mode !== 'img2img'
  if (request.mode === 'expand') return `${COMMON}\n\n${EXPAND}\n\n${instruct ? '' : kind}`.trim()
  return `${instruct ? EDIT_INSTRUCT : `${COMMON}\n\n${EDIT_DESCRIBE}\n\n${kind}`}`
}

export function userMessageFor(request: ImprovePromptRequest, hasPicture: boolean, hasSelection: boolean): string {
  const parts: string[] = []
  if (hasPicture) {
    parts.push(
      hasSelection
        ? 'The picture shows the image to edit; the area tinted red is what the person selected. The change applies only there.'
        : 'The picture shows the image to edit.',
    )
  }
  if (request.style?.trim()) parts.push(`Style to work in: ${request.style.trim()}.`)
  const variation = request.variation
  if (request.mode === 'generate' && variation && variation.total > 1) {
    parts.push(
      `Several different pictures are being made from this same request and each is written separately. Do not write the most obvious version: make this one distinct in composition and mood, leaning toward ${leaningFor(variation.index)}. Keep everything the person asked for.`,
    )
  }
  const text = request.text.trim()
  parts.push(text ? `The person asked: ${text}` : request.mode === 'expand' ? 'The person gave no direction.' : '')
  return parts.filter(Boolean).join('\n\n')
}

/** Strips the wrappers a chat model likes to add around a single prompt. */
export function cleanPrompt(raw: string): string {
  let text = raw.trim()
  text = text.replace(/^```[a-z]*\n?|\n?```$/gi, '').trim()
  text = text.replace(/^(prompt|instruction)\s*:\s*/i, '').trim()
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith('“') && text.endsWith('”'))) text = text.slice(1, -1).trim()
  return text
}

export function assertWritable(request: ImprovePromptRequest): void {
  if (!request.text.trim() && request.mode !== 'expand') {
    throw new ImageEngineError('invalid-request', 'there is nothing to improve: the request is empty')
  }
}
