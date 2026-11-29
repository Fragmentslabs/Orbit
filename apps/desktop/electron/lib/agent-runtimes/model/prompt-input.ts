import type { LanguageModelV4Prompt } from '@ai-sdk/provider'
import type { PromptImage } from '../types'

/**
 * The AI SDK sends the whole conversation on every call; a native CLI session
 * already holds it. This splits a prompt into the part the session has not seen
 * (the user messages after the last assistant message) and the part before it,
 * which only a NEW session needs, as a handoff.
 */

export interface SplitPrompt {
  instructions: string
  /** Text of the user messages after the last assistant message. */
  text: string
  images: PromptImage[]
  /** The conversation before that, as plain text, for a new session. Empty when there is none. */
  earlier: string
  /** The newest images of that earlier conversation. A new session has not seen them; a live one has. */
  earlierImages: PromptImage[]
}

/** A new session gets at most this many earlier images: each one is paid for in tokens. */
export const HANDOFF_MAX_IMAGES = 4

/** A handoff larger than this keeps its newest part: the CLI pays for every character. */
export const HANDOFF_MAX_CHARS = 32_000

type Message = LanguageModelV4Prompt[number]

function fileImage(part: { mediaType: string; data: unknown }): PromptImage | null {
  if (!part.mediaType.startsWith('image/')) return null
  const data = part.data as unknown
  if (typeof data === 'string') {
    const match = /^data:[^;]+;base64,(.*)$/s.exec(data)
    return { mediaType: part.mediaType, data: match ? match[1] : data }
  }
  if (data instanceof Uint8Array) return { mediaType: part.mediaType, data: Buffer.from(data).toString('base64') }
  if (data && typeof data === 'object' && 'type' in data) {
    const tagged = data as { type: string; data?: unknown; text?: string }
    if (tagged.type === 'data' && tagged.data instanceof Uint8Array) {
      return { mediaType: part.mediaType, data: Buffer.from(tagged.data).toString('base64') }
    }
    if (tagged.type === 'data' && typeof tagged.data === 'string') {
      return { mediaType: part.mediaType, data: tagged.data.replace(/^data:[^;]+;base64,/, '') }
    }
  }
  // A URL image cannot reach a CLI without a download; the text of the turn already names it.
  return null
}

function messageText(message: Message): string {
  if (message.role === 'system') return message.content
  const pieces: string[] = []
  for (const part of message.content) {
    if (part.type === 'text') pieces.push(part.text)
    else if (part.type === 'tool-call') pieces.push(`[tool ${part.toolName}]`)
  }
  return pieces.join('\n').trim()
}

export function renderHandoff(messages: readonly Message[], maxChars = HANDOFF_MAX_CHARS): string {
  const blocks: string[] = []
  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'assistant') continue
    const text = messageText(message)
    if (text) blocks.push(`[${message.role}]\n${text}`)
  }
  let joined = blocks.join('\n\n')
  if (joined.length > maxChars) joined = `…\n${joined.slice(joined.length - maxChars)}`
  return joined
}

export function splitPrompt(prompt: LanguageModelV4Prompt): SplitPrompt {
  const instructions = prompt
    .filter((m): m is Extract<Message, { role: 'system' }> => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n')
  const conversation = prompt.filter((m) => m.role !== 'system')
  let lastAssistant = -1
  for (let i = conversation.length - 1; i >= 0; i--) {
    if (conversation[i].role === 'assistant') {
      lastAssistant = i
      break
    }
  }
  const pending = conversation.slice(lastAssistant + 1)
  const texts: string[] = []
  const images: PromptImage[] = []
  for (const message of pending) {
    if (message.role !== 'user') continue
    for (const part of message.content) {
      if (part.type === 'text') texts.push(part.text)
      else if (part.type === 'file') {
        const image = fileImage(part)
        if (image) images.push(image)
      }
    }
  }
  const earlierMessages = conversation.slice(0, lastAssistant + 1)
  const earlierImages: PromptImage[] = []
  for (const message of earlierMessages) {
    if (message.role !== 'user') continue
    for (const part of message.content) {
      if (part.type !== 'file') continue
      const image = fileImage(part)
      if (image) earlierImages.push(image)
    }
  }
  return {
    instructions,
    text: texts.join('\n\n'),
    images,
    earlier: renderHandoff(earlierMessages),
    earlierImages: earlierImages.slice(-HANDOFF_MAX_IMAGES),
  }
}

/** The text a NEW native session gets: the earlier conversation, then the new message. */
export function withHandoff(split: SplitPrompt): string {
  if (!split.earlier) return split.text
  return [
    '<earlier-conversation>',
    'This conversation started before this session. What was said so far, for context only:',
    '',
    split.earlier,
    '</earlier-conversation>',
    '',
    split.text,
  ].join('\n')
}
