import type { ChatMessage, MessagePart, TextPart } from "./chat"

/**
 * Pure pieces of call mode (voice conversation). They live outside the hook so they
 * can be tested without a DOM, microphone or IPC.
 */

/**
 * Level (0..1, see `pcmLevel`) from which a microphone block counts as
 * speech: ~-34 dB. Room noise stays well below; normal voice, well above.
 */
export const SPEECH_LEVEL = 0.35

/**
 * Already speaking, this level (~-41 dB) is enough for the speech to CONTINUE: the end of a
 * syllable, a voice that drops at the end of the sentence and the breathing between sentences
 * do not count as silence. Hysteresis: starting requires more than continuing.
 */
export const SPEECH_CONTINUE_LEVEL = 0.2

/**
 * Is the block speech? Before the first word the high threshold applies; after it, the low
 * one — but never below the room noise (`noise`, measured before the person
 * speaks) with a margin: in an environment with a fan, the pure low threshold would never
 * let the turn end.
 */
export function isSpeech(level: number, speaking: boolean, noise = 0): boolean {
  if (!speaking) return level >= SPEECH_LEVEL
  const floor = Math.min(SPEECH_LEVEL, Math.max(SPEECH_CONTINUE_LEVEL, noise + 0.12))
  return level >= floor
}

/** Moving average of the background noise, fed only with the silence before the speech. */
export function trackNoise(noise: number, level: number): number {
  return noise === 0 ? level : noise * 0.9 + level * 0.1
}

/**
 * Is the person's turn over? Only after they have said something (silence before the
 * first word ends nothing) and after a continuous silence of `silenceMs`.
 */
export function turnEnded(state: { heardSpeech: boolean; lastSpeechAt: number; now: number; silenceMs: number }): boolean {
  return state.heardSpeech && state.now - state.lastSpeechAt >= state.silenceMs
}

/**
 * How much of the written answer is read aloud:
 *   - "all":    everything the voice can read (the person asked to hear it all: a story, a reading);
 *   - "digest": the opening of each paragraph within a budget (the default quick answer);
 *   - "screen": nothing — the answer stays on the screen.
 * In every mode the voice speaks only a subset of what was written, never another text.
 */
export type VoiceDelivery = "all" | "digest" | "screen"

/** What applies when the request itself did not ask for a delivery. */
export const DEFAULT_VOICE_DELIVERY: VoiceDelivery = "digest"

function plainText(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’‘`]/g, "'")
}

const SCREEN_ONLY_CUES: readonly RegExp[] = [
  /\b(so|somente|apenas)\s+(na\s+|no\s+)?(tela|texto)\b/,
  /\bnao\s+(leia|le|ler|fale|fala|diga|dizer)\b/,
  /\bsem\s+(voz|audio)\b/,
  /\b(text|screen)\s+only\b/,
  /\bno\s+voice\b/,
  /\bsilent(ly)?\b/,
  /\b(don'?t|do not|dont)\s+read\s+(it\s+|this\s+|that\s+)?(aloud|out loud)\b/,
  /\bjust\s+show\s+(it|this|that)\b/,
]

const FULL_CUES: readonly RegExp[] = [
  /\b(leia|le|ler|fale|fala|diga|dizer|conte|conta|contar)\b.{0,40}\b(tudo|inteiro|inteira|inteirinho|inteirinha|completo|completa)\b/,
  /\b(leia|le|ler)\s+(isso|isto|essa|esse|aqui)\b/,
  /\b(leia|le|ler)\b.{0,20}\b(pra|para)\s+mim\b/,
  /\b(conta|conte|contar|me\s+conta|me\s+conte)\b.{0,30}\b(historia|estoria)\b/,
  /\b(narra|narre|narrar)\b/,
  /\bem voz alta\b/,
  /\b(read|say|speak|tell)\b.{0,40}\b(all|everything|the whole|the entire|whole thing|it all|to me|aloud|out loud)\b/,
  /\b(tell\s+(me|us)|tell)\b.{0,20}\b(a\s+|an\s+)?story\b/,
  /\b(aloud|out loud)\b/,
]

const DIGEST_CUES: readonly RegExp[] = [
  /\b(resume|resuma|resumir|resumo)\b.{0,30}\b(falando|falado|em\s+voz\s+alta|na\s+voz|aloud|out\s+loud|spoken)\b/,
  /\b(so|somente|apenas)\s+(o\s+)?resumo\b/,
  /\b(summary|summarize|summarise)\b.{0,20}\b(aloud|out\s+loud|spoken)\b/,
]

/**
 * The delivery the person asked for in this request, read from simple cues ("lê tudo", "conta uma
 * história", "só na tela", "resume falando"); null when they did not say, so the surface's default
 * applies. Deliberately a small deterministic reader: choosing what to read aloud is not a model call.
 */
export function detectVoiceDelivery(text: string): VoiceDelivery | null {
  const plain = plainText(text)
  if (SCREEN_ONLY_CUES.some((pattern) => pattern.test(plain))) return "screen"
  if (FULL_CUES.some((pattern) => pattern.test(plain))) return "all"
  if (DIGEST_CUES.some((pattern) => pattern.test(plain))) return "digest"
  return null
}

const CONTINUE_COMMANDS: readonly RegExp[] = [
  /^(pode\s+)?(continua|continuar|continue)(\s+(lendo|ai|o\s+resto))?(\s+por\s+favor)?$/,
  /^(segue|segue\s+lendo|vai\s+lendo)$/,
  /^(le|leia|ler|fale|fala|diga)\s+(o\s+)?(resto|restante|tudo|o\s+que\s+faltou|que\s+faltou)(\s+(pra|para)\s+mim)?$/,
  /^o\s+resto$/,
  /^(please\s+)?(continue|go\s+on|keep\s+going|keep\s+reading)(\s+reading)?$/,
  /^(read|say|speak)(\s+(me|us))?\s+(the\s+)?rest(\s+of\s+it)?$/,
  /^read\s+(it\s+)?all$/,
]

/** True when the utterance is a pure "keep going / read the rest" command. */
export function isVoiceContinue(text: string): boolean {
  const plain = plainText(text).trim().replace(/[.!?,;:]+$/g, "").replace(/\s+/g, " ")
  if (!plain || plain.length > 60) return false
  return CONTINUE_COMMANDS.some((pattern) => pattern.test(plain))
}

/** What the call speaks of an answer (see `callSpeech`). */
export interface CallSpeech {
  /** Prose BEFORE the first tool: spoken as it arrives. */
  lead: string
  /** The answer has already called some tool. */
  hasTool: boolean
  /** With tools: the prose after the last one of them — the final answer. */
  final: string | null
  /** What the voice did NOT say of the answer — kept for "read the rest" / "continue". */
  rest: string
}

const isProse = (part: MessagePart): part is TextPart => part.type === "text" && part.source === undefined
/** Text and reasoning do not break a block; a tool, an agent, an image etc. break it. */
const isTextish = (part: MessagePart) => part.type === "text" || part.type === "reasoning"

/**
 * Reasoning that leaked into the text (` thinking…</think>`, from gateways that do not
 * separate it). A tag still open — the reasoning in the middle of the streaming — takes
 * everything that comes after it along.
 */
export function stripThinking(text: string): string {
  return text.replace(/<think(?:ing)?>[\s\S]*?(<\/think(?:ing)?>|$)/gi, "")
}

/**
 * Fenced blocks (code, mermaid, orbit-ui) and table rows are for the eyes. They are cut here, on
 * the whole text, because `speechText` later sees one sentence at a time and would lose the fence.
 * Only the speech uses it: the screen keeps the blocks.
 */
function stripVisualBlocks(text: string): string {
  return text.replace(/```[\s\S]*?(```|$)/g, "").replace(/^[ \t]*\|.*$\n?/gm, "")
}

/**
 * A line cut into sentences that, glued back, give exactly the line. A sentence ends at a terminator
 * followed by whitespace or the end, so a dot inside a word ("biography.com", "3.5") does not end
 * one. It is built by slicing at the boundaries: a global `match` would silently drop whatever
 * does not match.
 */
function sentencesOf(line: string): string[] {
  const sentences: string[] = []
  let from = 0
  for (const boundary of line.matchAll(/[.!?…;:]+(?:\s+|$)/g)) {
    const end = (boundary.index ?? 0) + boundary[0].length
    sentences.push(line.slice(from, end))
    from = end
  }
  if (from < line.length) sentences.push(line.slice(from))
  return sentences
}

/** Words one line may speak (its first sentence is always spoken) and the whole answer may speak. */
export const DIGEST_LINE_WORDS = 45
export const DIGEST_TOTAL_WORDS = 120

/** Running state of the digest, one sentence at a time. */
export interface SpokenDigestCursor {
  readonly delivery: VoiceDelivery
  /** Words already spoken on the current line. */
  lineWords: number
  /** Words already spoken in the whole answer. */
  totalWords: number
}

export function createSpokenDigestCursor(delivery: VoiceDelivery = DEFAULT_VOICE_DELIVERY): SpokenDigestCursor {
  return { delivery, lineWords: 0, totalWords: 0 }
}

/**
 * Decides whether one sentence is spoken and advances the counters. The decision depends only on
 * the sentences before it, so while the text grows what was already released never changes.
 * A sentence that closes a line (`\n` at the end) restarts the line budget.
 * Shared by the whole-text digest here and the streaming digest of @orbit/voice-call: one rule.
 */
export function digestSpeaks(cursor: SpokenDigestCursor, sentence: string): boolean {
  const words = sentence.split(/\s+/).filter(Boolean).length
  let speaks: boolean
  if (cursor.delivery === "all") speaks = true
  else if (cursor.delivery === "screen") speaks = false
  else if (words === 0) speaks = true
  else speaks = cursor.totalWords < DIGEST_TOTAL_WORDS && (cursor.lineWords === 0 || cursor.lineWords + words <= DIGEST_LINE_WORDS)
  if (speaks && cursor.delivery === "digest" && words > 0) {
    cursor.lineWords += words
    cursor.totalWords += words
  }
  if (sentence.endsWith("\n")) cursor.lineWords = 0
  return speaks
}

export interface SpokenDigestParts {
  /** What is read aloud (empty when the delivery is screen-only). */
  spoken: string
  /** What stays on the screen only, to be marked and offered as "read the rest". */
  rest: string
}

/**
 * Splits an answer into what the voice says and what only the screen shows, in the delivery mode:
 * a strict subset of the same text, never a rewritten version, so the history and the audio cannot
 * disagree. In `digest`, per line (paragraph, list item) sentences are spoken while the line stays
 * within DIGEST_LINE_WORDS, and always the first; past DIGEST_TOTAL_WORDS the rest stays on screen.
 * A short answer goes whole.
 */
export function spokenDigestParts(text: string, delivery: VoiceDelivery = DEFAULT_VOICE_DELIVERY): SpokenDigestParts {
  if (delivery === "all") return { spoken: text, rest: "" }
  if (delivery === "screen") return { spoken: "", rest: text.trim() }
  const cursor = createSpokenDigestCursor(delivery)
  const spokenLines: string[] = []
  const restLines: string[] = []
  for (const line of text.split("\n")) {
    let spoken = ""
    let rest = ""
    for (const sentence of sentencesOf(line)) {
      if (digestSpeaks(cursor, sentence)) spoken += sentence
      else rest += sentence
    }
    cursor.lineWords = 0
    spokenLines.push(spoken)
    if (rest.trim()) restLines.push(rest.trim())
  }
  return { spoken: spokenLines.join("\n"), rest: restLines.join("\n") }
}

/** What of the written answer is worth SAYING in the delivery mode (see `spokenDigestParts`). */
export function spokenDigest(text: string, delivery: VoiceDelivery = DEFAULT_VOICE_DELIVERY): string {
  return spokenDigestParts(text, delivery).spoken
}

/**
 * Speech policy of the call. Speaking ALL the prose of an answer with
 * tools read out loud the narration the model writes between one
 * tool and another ("let me check X… now Y…", sometimes the reasoning
 * itself) — on screen it stays collapsed under "N actions", in the voice it does not. So:
 *
 *   - without tools: the answer is the `lead` itself, spoken in streaming;
 *   - with tools: from the `lead` only the waiting sentence ("let me search")
 *     already spoken; the narration in the middle, never; and the `final` (prose after the last
 *     tool) when the turn ends.
 *
 * Engine texts (with `source`) do not exist for the speech, as on screen.
 */
export function callSpeech(message: ChatMessage, delivery: VoiceDelivery = DEFAULT_VOICE_DELIVERY): CallSpeech {
  // Compaction summary: context for the model, never speech.
  if (message.role !== "assistant" || message.summary) return { lead: "", hasTool: false, final: null, rest: "" }
  const parts = message.parts.filter((part) => !(part.type === "text" && part.source !== undefined))
  let i = 0
  let lead = ""
  for (; i < parts.length && isTextish(parts[i]); i++) {
    if (isProse(parts[i])) lead += (parts[i] as TextPart).text
  }
  const cleanLead = stripVisualBlocks(stripThinking(lead))
  const hasTool = i < parts.length
  if (!hasTool) {
    const { spoken, rest } = spokenDigestParts(cleanLead, delivery)
    return { lead: spoken, hasTool, final: null, rest }
  }
  let j = parts.length
  while (j > 0 && isTextish(parts[j - 1])) j--
  const cleanTail = stripVisualBlocks(stripThinking(
    parts
      .slice(j)
      .filter(isProse)
      .map((part) => part.text)
      .join(""),
  ))
  const leadParts = spokenDigestParts(cleanLead, delivery)
  const tailParts = spokenDigestParts(cleanTail, delivery)
  const tail = tailParts.spoken.trim()
  // The `lead` ended on a tool: the break closes its last sentence.
  return { lead: `${leadParts.spoken}\n`, hasTool, final: tail || null, rest: tailParts.rest }
}

/**
 * What can still be SPOKEN of an answer that arrives in pieces: from the point already
 * spoken (`from`) to the end of the last complete sentence. With the answer finished
 * (`final`), everything that is left goes. `next` is the new point already spoken.
 *
 * Speaking sentence by sentence is what keeps the call in real time: the first sentence
 * already plays while the model writes the following ones.
 */
export function takeSpeakable(text: string, from: number, final: boolean): { chunk: string; next: number } {
  const rest = text.slice(from)
  if (final) return { chunk: rest.trim(), next: text.length }
  // End of sentence: punctuation followed by a space/newline, or a line break.
  const boundary = /[.!?…;:](?=\s)|\n/g
  let end = -1
  for (let match = boundary.exec(rest); match; match = boundary.exec(rest)) {
    // The "1." of a numbered list is formatting, not the end of a sentence of its own.
    if (match[0] === "." && /(?:^|\n)[ \t]*\d{1,3}$/.test(rest.slice(0, match.index))) continue
    end = match.index + match[0].length
  }
  if (end <= 0) return { chunk: "", next: from }
  return { chunk: rest.slice(0, end).trim(), next: from + end }
}

/**
 * The beginning of `text` that has already been said, cut at a word boundary: the subtitle
 * of call mode grows along with the audio without cutting a word in half.
 * `fraction` is 0..1 of what has played.
 */
export function spokenPrefix(text: string, fraction: number): string {
  if (!text) return ""
  if (fraction >= 1) return text
  if (!Number.isFinite(fraction) || fraction <= 0) return ""
  const cut = Math.ceil(text.length * fraction)
  if (cut >= text.length) return text
  // The first space after the cut: the word that started only comes in when
  // it is whole (or when it is the last one).
  const rest = text.slice(cut)
  const gap = rest.search(/\s/)
  return gap === -1 ? text : text.slice(0, cut + gap)
}

/**
 * Slice of `text` that belongs to chunk `index` of `total`. It is the path for whoever
 * sends only the sliced audio, without the chunk text (the model route): it divides
 * by words so the slices neither overlap nor leave a hole.
 */
export function speechPieceText(text: string, index: number, total: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0 || total <= 0 || index < 0 || index >= total) return ""
  if (total === 1) return words.join(" ")
  const start = Math.round((words.length * index) / total)
  const end = Math.round((words.length * (index + 1)) / total)
  return words.slice(start, Math.max(start, end)).join(" ")
}

/** A subtitle line and the stretch it covers in the normalized text. */
export interface CaptionLine {
  text: string
  /** Index of the first character of the line in the normalized text. */
  start: number
  /** Index right after the last character of the line. */
  end: number
}

/** Spaces, line breaks and tabs into a single space — the subtitle's measure. */
export function normalizeSpeech(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

/**
 * Cuts the speech into short subtitle lines (up to `maxChars`), always at a word
 * boundary: the call panel shows two — the one being said and the
 * next one —, so each line has to fit in one visual line.
 */
export function captionLines(text: string, maxChars = 48): CaptionLine[] {
  const normalized = normalizeSpeech(text)
  if (!normalized) return []
  const lines: CaptionLine[] = []
  let from = 0
  while (from < normalized.length) {
    let end = Math.min(normalized.length, from + maxChars)
    if (end < normalized.length) {
      const space = normalized.lastIndexOf(" ", end)
      if (space > from) end = space
    }
    const line = normalized.slice(from, end).trim()
    if (line) lines.push({ text: line, start: from, end })
    from = end
    while (from < normalized.length && normalized[from] === " ") from++
  }
  return lines
}

/**
 * Index of the line being said for a position (in characters) in the
 * normalized text. Positions in the space between two lines stay on the
 * previous one; the next one only takes over when its first letter begins.
 */
export function captionIndexAt(lines: CaptionLine[], position: number): number {
  let index = 0
  for (let i = 0; i < lines.length; i++) if (lines[i].start <= position) index = i
  return index
}

/**
 * Does the call belong to this composer? Only the id decides: the call always starts
 * with a real session (the composer creates one before connecting when it is in a
 * new chat), so there is no longer a "pending owner" without an id.
 */
export function isCallOwner({
  callSessionId,
  sessionId,
}: {
  callSessionId: string | null
  sessionId?: string
}): boolean {
  return callSessionId != null && callSessionId === sessionId
}

/**
 * Markdown → text that sounds good out loud. The call prompt already asks for plain
 * text; this is the net for what escapes (a bold, a link, a code block).
 */
export function speechText(markdown: string): string {
  return (
    markdown
      // A code block is not read out loud.
      .replace(/```[\s\S]*?(```|$)/g, " ")
      .replace(/`([^`]*)`/g, "$1")
      // Numbered references ([1], [2](url)) are for the eyes: they disappear.
      .replace(/\[\^?\d+(?:\s*[,–-]\s*\d+)*\](\([^)]*\))?/g, "")
      // [text](url) → text; a loose URL disappears.
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(?:https?:\/\/|www\.)[^\s<>]*[^\s<>.,;:!?'")\]]/gi, "")
      // Heading, quote, list and table markers.
      .replace(/^\s{0,3}(#{1,6}|>)\s*/gm, "")
      .replace(/^\s*([-*+]|\d+[.)])\s+/gm, "")
      .replace(/\|/g, " ")
      // Emphasis.
      .replace(/(\*\*|__|\*|_|~~)(?=\S)([^*_~]+?)\1/g, "$2")
      .replace(/[ \t]+/g, " ")
      .replace(/\s*\n\s*/g, "\n")
      .trim()
  )
}
