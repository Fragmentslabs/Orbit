/**
 * The ranking of the model picker's search. The first design was cmdk's own fuzzy score, which put a model
 * whose name merely contains the text in front of the provider named by it ("codex" listed other providers'
 * models before Codex). Here the level of the match rules: a whole match beats a start, a start beats a word's
 * start, and that beats a part of the text; on a tie the provider beats the model name and the model name
 * beats its id.
 */

/** Separates the provider name, the model name and the model id in an item's `value`. */
export const SEARCH_SEPARATOR = "\u001f"

/** The mark a "recent" item carries as a fourth part: it ranks one point under the same model in its own group. */
export const RECENT_MARK = "recent"

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
}

/** 0 when `text` has no `token`; else the level: 4 whole, 3 start, 2 start of a word, 1 inside. */
function level(text: string, token: string): number {
  if (!text || !token) return 0
  if (text === token) return 4
  if (text.startsWith(token)) return 3
  if (new RegExp(`(?:^|[\\s/_.:-])${token.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`, "u").test(text)) return 2
  return text.includes(token) ? 1 : 0
}

/** The letters of `token` in order inside `text`: the last resort, for a typo or a dropped letter. */
function subsequence(text: string, token: string): boolean {
  let at = 0
  for (const char of text) if (char === token[at] && ++at === token.length) return true
  return false
}

/** Every token must match somewhere; the score is the one of the weakest token. Higher ranks first. */
export function scoreModelSearch(value: string, search: string): number {
  const tokens = normalize(search).split(/\s+/u).filter(Boolean)
  if (tokens.length === 0) return 1
  const parts = value.split(SEARCH_SEPARATOR)
  const recent = parts[3] === RECENT_MARK ? 1 : 0
  // A value with no separator (a rotation) is one name.
  const [provider, model, id] = parts.length === 1 ? [normalize(parts[0] ?? ""), "", ""] : parts.slice(0, 3).map(normalize)

  let weakest = Infinity
  for (const token of tokens) {
    const best = Math.max(
      level(provider ?? "", token) * 10 + 2,
      level(model ?? "", token) * 10 + 1,
      level(id ?? "", token) * 10,
    )
    // Levels 1..4 give 10..42; no level is 0..2, which only a subsequence can lift.
    const strength =
      best >= 10 ? best : subsequence(provider ?? "", token) || subsequence(model ?? "", token) ? 5 : 0
    if (strength === 0) return 0
    weakest = Math.min(weakest, strength)
  }
  return weakest * 2 + (weakest === Infinity ? 0 : 1) - recent
}
