const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu

/** Number of words in a transcript ("uh-huh" counts as one). */
export function countWords(text: string): number {
  return (text.match(WORD) ?? []).length
}

/** Joins two pieces of speech with a single space, ignoring empty pieces. */
export function joinText(first: string, second: string): string {
  const a = first.trim()
  const b = second.trim()
  if (a && b) return `${a} ${b}`
  return a || b
}
