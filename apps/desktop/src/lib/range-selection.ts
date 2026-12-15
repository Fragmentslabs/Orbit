/**
 * Range selection for a list, the Shift+click of every file manager: the ids from the anchor to the
 * clicked one, in the order the rows are shown, both ends included.
 *
 * `order` is the visible order (rows hidden inside a collapsed folder are simply not in it). With no
 * usable anchor (never set, or no longer in the list) the range is the clicked row alone.
 */
export function rangeBetween(order: readonly string[], anchor: string | null | undefined, target: string): string[] {
  const to = order.indexOf(target)
  if (to === -1) return []
  const from = anchor ? order.indexOf(anchor) : -1
  if (from === -1) return [target]
  const [start, end] = from <= to ? [from, to] : [to, from]
  return order.slice(start, end + 1)
}

/** Ids in `nodes` document order, each once (a row can be rendered in two places). */
export function orderedIds(values: Iterable<string | null | undefined>): string[] {
  const seen = new Set<string>()
  for (const value of values) if (value) seen.add(value)
  return [...seen]
}
