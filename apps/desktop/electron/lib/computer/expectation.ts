import { roleWord, searchable } from './observe'
import type { ObservationRecord } from './registry'

/**
 * Verification by a declared expectation. The model says what success looks like
 * (an element appears or vanishes, a label reads some text) and the tool checks it against
 * the live tree after the action, instead of the model inferring it from a diff.
 *
 * Everything here reads the observation model (role + the text of the element line); it
 * never touches the driver, and what it reports back from the screen is data, not
 * instructions.
 */

/** An element by description (role and/or text), or by the identity of a previously observed element. */
export interface ElementMatcher {
  text?: string
  role?: string
  /** Frozen identity of an element observed before the action (see `freezeIdentity`) */
  identity?: ElementIdentity
}

export interface ElementIdentity {
  role: string
  title: string | null
  ref?: string
}

export interface Expectation {
  /** Text that must appear anywhere (an element line or the window title) */
  text?: string
  /** Text that must disappear */
  gone?: string
  element_appears?: ElementMatcher
  element_vanishes?: ElementMatcher
  label_matches?: { find: ElementMatcher; contains?: string; equals?: string }
}

export interface Check {
  kind: 'text' | 'gone' | 'element_appears' | 'element_vanishes' | 'label_matches'
  met: boolean
  /** What the tree showed, short and quoted — screen data */
  seen: string
}

export interface Verdict {
  verified: boolean
  checks: Check[]
}

const MAX_SEEN = 80

export const hasExpectation = (e: Expectation | undefined): e is Expectation =>
  Boolean(e && (e.text || e.gone || e.element_appears || e.element_vanishes || e.label_matches))

const clip = (text: string) => (text.length > MAX_SEEN ? `${text.slice(0, MAX_SEEN - 1)}…` : text)
const quoted = (text: string) => JSON.stringify(clip(text))

export function freezeIdentity(handle: { role: string; title: string | null; ref?: string }): ElementIdentity {
  return { role: handle.role, title: handle.title, ...(handle.ref ? { ref: handle.ref } : {}) }
}

/** Indices of the elements of the observation that satisfy the matcher. */
export function matchElements(record: ObservationRecord, matcher: ElementMatcher): number[] {
  const needle = matcher.text?.toLowerCase() ?? null
  const role = matcher.role ? roleWord(matcher.role) : null
  const out: number[] = []
  for (const [index, handle] of record.elements) {
    if (matcher.identity) {
      const id = matcher.identity
      // `ref` is the host's identity when it exists (Windows); otherwise role + title.
      if (id.ref && handle.ref) {
        if (id.ref !== handle.ref) continue
      } else if (handle.role !== id.role || (handle.title ?? null) !== id.title) continue
    }
    if (role && !roleWord(handle.role).includes(role)) continue
    if (needle) {
      const body = record.bodies?.get(index)
      if (!body || !searchable(body).includes(needle)) continue
    }
    out.push(index)
  }
  return out
}

/** The quoted strings of an element line (its title, value and description). */
function labelsOf(body: string): string[] {
  const labels: string[] = []
  // Same cut as `searchable` (no actions/position) but keeping the case for the report.
  for (const m of body.replace(/ (actions: |@\d+,\d+ |offscreen\b).*$/, '').matchAll(/"((?:[^"\\]|\\.)*)"/g)) labels.push(m[1])
  return labels
}

export function mentions(record: ObservationRecord, text: string): boolean {
  const needle = text.toLowerCase()
  if (record.window.title?.toLowerCase().includes(needle)) return true
  for (const body of record.bodies?.values() ?? []) if (searchable(body).includes(needle)) return true
  return false
}

function describeFirst(record: ObservationRecord, indices: number[]): string {
  const body = record.bodies?.get(indices[0])
  return body ? quoted(searchable(body).trim()) : `element ${indices[0]}`
}

/** Evaluates the expectation against one observation. Pure: no waiting, no side effects. */
export function evaluate(record: ObservationRecord, expectation: Expectation): Verdict {
  const checks: Check[] = []
  if (expectation.text) {
    const met = mentions(record, expectation.text)
    checks.push({ kind: 'text', met, seen: met ? `${quoted(expectation.text)} is on screen` : `${quoted(expectation.text)} not on screen` })
  }
  if (expectation.gone) {
    const met = !mentions(record, expectation.gone)
    checks.push({ kind: 'gone', met, seen: met ? `${quoted(expectation.gone)} is gone` : `${quoted(expectation.gone)} is still on screen` })
  }
  if (expectation.element_appears) {
    const hits = matchElements(record, expectation.element_appears)
    checks.push({
      kind: 'element_appears',
      met: hits.length > 0,
      seen: hits.length ? `${hits.length} match(es), first ${describeFirst(record, hits)}` : 'no element matches',
    })
  }
  if (expectation.element_vanishes) {
    const hits = matchElements(record, expectation.element_vanishes)
    checks.push({
      kind: 'element_vanishes',
      met: hits.length === 0,
      seen: hits.length ? `still ${hits.length} match(es), first ${describeFirst(record, hits)}` : 'no element matches any more',
    })
  }
  if (expectation.label_matches) {
    const { find, contains, equals } = expectation.label_matches
    const hits = matchElements(record, find)
    if (hits.length === 0) {
      checks.push({ kind: 'label_matches', met: false, seen: 'the element was not found' })
    } else {
      const bodies = hits.map((i) => record.bodies?.get(i) ?? '')
      const labels = bodies.flatMap(labelsOf)
      const lc = contains?.toLowerCase()
      const le = equals?.toLowerCase()
      const met = bodies.some((b) => {
        if (le !== undefined) return labelsOf(b).some((l) => l.toLowerCase() === le)
        if (lc !== undefined) return searchable(b).includes(lc)
        return false
      })
      checks.push({ kind: 'label_matches', met, seen: `label${labels.length === 1 ? '' : 's'} ${labels.length ? labels.slice(0, 3).map(quoted).join(', ') : '(none)'}` })
    }
  }
  return { verified: checks.length > 0 && checks.every((c) => c.met), checks }
}

/** One short phrase of what was expected, for the result line. */
export function describeExpectation(e: Expectation): string {
  const parts: string[] = []
  if (e.text) parts.push(`${quoted(e.text)} on screen`)
  if (e.gone) parts.push(`${quoted(e.gone)} gone`)
  const m = (x: ElementMatcher) => [x.role, x.text && quoted(x.text), x.identity && 'the acted element'].filter(Boolean).join(' ') || 'element'
  if (e.element_appears) parts.push(`${m(e.element_appears)} appears`)
  if (e.element_vanishes) parts.push(`${m(e.element_vanishes)} vanishes`)
  if (e.label_matches) {
    const l = e.label_matches
    parts.push(`${m(l.find)} label ${l.equals !== undefined ? `equals ${quoted(l.equals)}` : `contains ${quoted(l.contains ?? '')}`}`)
  }
  return parts.join(' and ') || 'the expected state'
}

/** Shapes the checks of a verdict as one line: what was seen, in the tree's words. */
export function seenLine(verdict: Verdict): string {
  return verdict.checks.map((c) => `${c.met ? '✓' : '✗'} ${c.seen}`).join('; ')
}
