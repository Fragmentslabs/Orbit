/**
 * Final clean-up. Keeps sentence punctuation (so downstream sentence splitting still works) and
 * line breaks (one per line, no blank lines), but never leaves double spaces, a space before
 * punctuation, doubled commas or empty parentheses.
 */
export function tidy(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line
        .replace(/[ \t ]+/g, " ")
        .replace(/\(\s*\)/g, "")
        .replace(/ +([,.;:!?…])/g, "$1")
        .replace(/([,;:])(?: *[,;:])+/g, "$1")
        .replace(/[,;:]+ *([.!?])/g, "$1")
        .replace(/\.{4,}/g, "...")
        .replace(/^[\s,;:.-]+/, "")
        .replace(/ +$/, "")
        .replace(/,$/, ".")
        .trim(),
    )
    .filter((line) => /[\p{L}\d]/u.test(line))
    .join("\n")
}
