import type { Lexicon } from "./lexicon"

const FENCE = /(```|~~~)[\s\S]*?(?:\1|$)/g
const EMOJI =
  /(?:(?![↔→←])\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}️‍⃣✓✗✘])+/gu
const ENTITIES: ReadonlyArray<readonly [RegExp, string]> = [
  [/&nbsp;/g, " "], [/&amp;/g, "&"], [/&lt;/g, "<"], [/&gt;/g, ">"], [/&quot;/g, '"'], [/&#39;|&apos;/g, "'"],
]
// A path ends on a character that is not sentence punctuation.
const PATH_TAIL = String.raw`[^\s"'` + "`" + String.raw`]*[^\s"'` + "`" + String.raw`.,;:!?)]`
const WINDOWS_PATH = new RegExp(String.raw`(?<![\p{L}\d])[A-Za-z]:[\\/]` + PATH_TAIL, "gu")
const ABSOLUTE_PATH = new RegExp(String.raw`(?<![\p{L}\d/.])(?:~/|\.{1,2}/|/(?=[\w.]))` + PATH_TAIL, "gu")
const RELATIVE_PATH = /(?<![\p{L}\d/.:-])(?=[\w.-]*[A-Za-z])[\w.-]+(?:\/[\w.-]+){2,}/gu

/** Block-level markers, one line at a time: headings, quotes, lists, rules, table frames. */
function stripBlockMarkers(text: string): string {
  return text
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]{0,3}(?:>[ \t]*)+/gm, "")
    .replace(/^[ \t]*(?:[-*+•●◦▪‣∙]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]*)?/gm, "")
    .replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, "")
    .replace(/^[ \t]*=+[ \t]*$/gm, "")
    .replace(/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gm, "")
    .replace(/^[ \t]*\|[ \t]*/gm, "")
    .replace(/[ \t]*\|[ \t]*$/gm, "")
    .replace(/[ \t]*\|[ \t]*/g, ", ")
}

/** Bold, italics, strikethrough. Underscores only count at word edges so snake_case survives. */
function stripEmphasis(text: string): string {
  let out = text
  for (let pass = 0; pass < 2; pass++) {
    out = out
      .replace(/\*\*(?=\S)([^*\n]+?)(?<=\S)\*\*/g, "$1")
      .replace(/(?<![\p{L}\d])__(?=\S)([^_\n]+?)(?<=\S)__(?![\p{L}\d])/gu, "$1")
      .replace(/~~(?=\S)([^~\n]+?)(?<=\S)~~/g, "$1")
      .replace(/\*(?=\S)([^*\n]+?)(?<=\S)\*/g, "$1")
      .replace(/(?<![\p{L}\d_])_(?=\S)([^_\n]+?)(?<=\S)_(?![\p{L}\d_])/gu, "$1")
  }
  return out
}

/** The last segment of a path, or the hint when there is none. */
function pathHint(path: string, lex: Lexicon): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? lex.hints.path
}

/**
 * Removes everything that is formatting rather than speech: code, links, URLs, HTML, headings,
 * list/quote/table markers, emphasis, emoji. It covers what `speechText` of the shared package
 * removes, plus emails, paths, hashes and UUIDs.
 *
 * Decisions: fenced code is dropped entirely; inline code keeps its content; a link keeps its
 * text and loses its URL; a bare URL is dropped (the caller says "link" only when nothing else
 * would be spoken); an email becomes a spoken hint; a path is shortened to its last segment; a
 * commit hash or UUID becomes the word "hash"/"identifier".
 */
export function stripMarkup(input: string, lex: Lexicon): string {
  let text = input.replace(/\r\n?/g, "\n")
  for (const [pattern, replacement] of ENTITIES) text = text.replace(pattern, replacement)
  text = text
    .replace(FENCE, " ")
    .replace(/`([^`\n]*)`/g, "$1")
    .replace(/\[\^?\d+(?:\s*[,–-]\s*\d+)*\]\([^)]*\)/g, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/\[\^?\d+(?:\s*[,–-]\s*\d+)*\]/g, "")
    .replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/gi, "$1")
    .replace(/<([^<>\s@]+@[^<>\s]+)>/g, "$1")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?[A-Za-z][^<>]*>/g, " ")
    .replace(/(?:https?:\/\/|www\.)[^\s<>]*[^\s<>.,;:!?'")\]]/gi, "")
    .replace(/[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/gu, lex.hints.email)
    .replace(WINDOWS_PATH, (path) => pathHint(path, lex))
    .replace(ABSOLUTE_PATH, (path) => pathHint(path, lex))
    .replace(RELATIVE_PATH, (path) => (/\.[A-Za-z0-9]{1,5}$/.test(path) || path.split("/").length > 3 ? pathHint(path, lex) : path))
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, lex.hints.id)
    .replace(/(?<![\p{L}\d_])(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}(?![\p{L}\d_])/giu, lex.hints.hash)
  return stripEmphasis(stripBlockMarkers(text))
    .replace(EMOJI, " ")
    .replace(/[•●◦▪‣·]/g, ", ")
    .replace(/(?<=[\p{L}\d])_(?=[\p{L}\d])/gu, " ")
    .replace(/[`“”«»„"]/g, "")
    .replace(/[’‘]/g, "'")
    .replace(/[_\\^{}[\]]/g, " ")
}
