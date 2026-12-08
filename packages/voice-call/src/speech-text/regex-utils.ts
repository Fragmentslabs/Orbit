/** Escapes a literal so it can be embedded in a RegExp source. */
export function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&")
}

/** Alternation source of literals, longest first so "km/h" wins over "km". */
export function alternation(literals: Iterable<string>): string {
  return [...literals]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|")
}
