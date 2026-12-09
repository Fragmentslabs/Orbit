import type { ChatMessage, ImagePart } from "@shared/chat"
import { arrangeForView } from "@shared/chat-view"
import { stripThinking } from "@/src/lib/voice-call"

/**
 * What the panel shows of the last answer.
 *
 * In a turn with tools the model writes text along the way ("I'll bring the
 * Notes forward…") and a final message. Showing everything glued together, as before,
 * does not match the voice — which only speaks the opening wait and the final
 * message (see `callSpeech`). So:
 *  - working: the last narration, in gray (`progress`);
 *  - finished: only the final message (`final`) — the one being spoken, and the one that
 *    stays on the screen in text mode. Without text after the last tool, the
 *    last narration counts.
 * Without tools, the text is the answer itself and shows up as it arrives.
 */
export interface AnswerView {
  final: string
  progress: string
  /**
   * Pictures the agent put in the reply (web_image_show, image_import…). On screen they are
   * message parts of their own, not Markdown inside the text, so the text filter drops them.
   */
  images: ImagePart[]
  /**
   * The finished answer as the history reads it (same `arrangeForView`): sections of text and
   * the pictures that belong to each, in the order they were written. Empty while working.
   */
  blocks: AnswerBlock[]
}

export type AnswerBlock = { kind: "text"; id: string; text: string } | { kind: "images"; id: string; parts: ImagePart[] }

/** Text and pictures in order; tools and reasoning are not drawn. Pictures separated only by tools stay together. */
function answerBlocks(parts: ChatMessage["parts"]): AnswerBlock[] {
  const blocks: AnswerBlock[] = []
  for (const part of arrangeForView(parts, "summary")) {
    if (part.type === "image") {
      const last = blocks[blocks.length - 1]
      if (last?.kind === "images") last.parts.push(part)
      else blocks.push({ kind: "images", id: part.id, parts: [part] })
    } else if (part.type === "text" && part.source === undefined) {
      const text = stripThinking(part.text).trim()
      if (!text) continue
      const last = blocks[blocks.length - 1]
      if (last?.kind === "text") last.text += `\n\n${text}`
      else blocks.push({ kind: "text", id: part.id, text })
    }
  }
  return blocks
}

export function assistantView(messages: ChatMessage[] | undefined, since: number, busy: boolean): AnswerView {
  const empty: AnswerView = { final: "", progress: "", images: [], blocks: [] }
  if (!messages) return empty
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (message.role !== "assistant" || message.summary) continue
    if (since > 0 && message.createdAt < since) return empty
    const parts = message.parts.filter((part) => !(part.type === "text" && part.source === "internal"))
    const textOf = (from: number, to?: number) =>
      parts
        .slice(from, to)
        .flatMap((part) => (part.type === "text" ? [stripThinking(part.text).trim()] : []))
        .filter(Boolean)
    const images = parts.filter((part): part is ImagePart => part.type === "image")
    let lastWork = -1
    parts.forEach((part, index) => {
      if (part.type !== "text" && part.type !== "reasoning") lastWork = index
    })
    if (lastWork < 0) return { final: textOf(0).join("\n\n"), progress: "", images, blocks: [] }
    const narration = textOf(0).at(-1) ?? ""
    if (busy) return { final: "", progress: narration, images, blocks: [] }
    const blocks = answerBlocks(parts)
    const written = blocks.flatMap((block) => (block.kind === "text" ? [block.text] : []))
    // With sections, the whole answer is the text (for copying); otherwise the final message as before.
    const final = blocks.some((block) => block.kind === "images") && written.length > 0 ? written.join("\n\n") : textOf(lastWork + 1).join("\n\n") || narration
    return { final, progress: "", images, blocks }
  }
  return empty
}
