/**
 * Instant arithmetic for the overlay: a tiny, safe expression engine.
 *
 * No `eval`, no `Function`, no LLM — a tokenizer and a recursive-descent parser over a
 * closed grammar. The contract that matters is the negative one: anything that is not
 * unmistakably an expression returns `null` and falls through to the normal chat. It
 * never guesses (an ambiguous "1,234", a date, a phone number, a word we do not know).
 *
 * Framework-free: usable from the Electron main process and from the renderer.
 */

export type MathLocale = 'pt-BR' | 'en'

export interface MathResult {
  /** Numeric value. Always finite. */
  value: number
  /** Value formatted for the locale ("1.234,5" / "1,234.5"). */
  formatted: string
  /** The expression as understood, normalized with symbols ("15% × 200"). */
  expression: string
}

const MAX_INPUT = 200
const MAX_DEPTH = 40
/** Beyond this the value is shown in scientific notation instead of 20 digits. */
const MAX_PLAIN = 1e15

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'op'; value: '+' | '-' | '*' | '/' | '^' | '(' | ')' | '%' | 'of' }

/** Multi-word operators first, so "divided by" is not read as the unknown word "divided". */
const PHRASES: Array<[RegExp, string]> = [
  [/\bmultiplicado\s+por\b/g, ' * '],
  [/\bmultiplied\s+by\b/g, ' * '],
  [/\bdividido\s+por\b/g, ' / '],
  [/\bdivided\s+by\b/g, ' / '],
  [/\belevado\s+(?:a|à|ao)\b/g, ' ^ '],
  [/\bto\s+the\s+power\s+of\b/g, ' ^ '],
  [/\bpor\s+cento\b/g, ' % '],
  [/\bpercent\b/g, ' % '],
]

const WORDS: Record<string, Token> = {
  mais: { kind: 'op', value: '+' },
  plus: { kind: 'op', value: '+' },
  menos: { kind: 'op', value: '-' },
  minus: { kind: 'op', value: '-' },
  vezes: { kind: 'op', value: '*' },
  times: { kind: 'op', value: '*' },
  x: { kind: 'op', value: '*' },
}

/** Leading filler that people (or the dictation) put before the expression. */
const LEAD =
  /^(?:quanto\s+(?:é|e|são|sao|dá|da|fica)|calcul[ea]r?|conta|what\s+is|what's|whats|calculate|how\s+much\s+is|compute)\s+/

const CHAR_OPS: Record<string, Token> = {
  '+': { kind: 'op', value: '+' },
  '-': { kind: 'op', value: '-' },
  '−': { kind: 'op', value: '-' },
  '–': { kind: 'op', value: '-' },
  '*': { kind: 'op', value: '*' },
  '×': { kind: 'op', value: '*' },
  '·': { kind: 'op', value: '*' },
  '/': { kind: 'op', value: '/' },
  '÷': { kind: 'op', value: '/' },
  '^': { kind: 'op', value: '^' },
  '(': { kind: 'op', value: '(' },
  ')': { kind: 'op', value: ')' },
  '%': { kind: 'op', value: '%' },
}

/**
 * "1.234,5", "1,234.5", "2,5", "3.14" → number; `null` when the notation is ambiguous
 * ("1,234" could be 1.234 or 1234 — we refuse to pick one).
 */
export function parseNumberLiteral(raw: string): number | null {
  if (!/^\d[\d.,]*$/.test(raw) || /[.,]$/.test(raw) || /[.,]{2}/.test(raw)) return null
  const dots = raw.split('.').length - 1
  const commas = raw.split(',').length - 1
  let normalized: string
  if (dots > 0 && commas > 0) {
    const decimalSep = raw.lastIndexOf(',') > raw.lastIndexOf('.') ? ',' : '.'
    const groupSep = decimalSep === ',' ? '.' : ','
    const parts = raw.split(decimalSep)
    if (parts.length !== 2) return null
    const groups = parts[0].split(groupSep)
    if (groups.length < 2 || groups[0].length > 3 || groups.slice(1).some((g) => g.length !== 3)) return null
    if (parts[1].includes(groupSep)) return null
    normalized = `${groups.join('')}.${parts[1]}`
  } else if (dots + commas === 0) {
    normalized = raw
  } else {
    const sep = dots > 0 ? '.' : ','
    const parts = raw.split(sep)
    if (parts.length > 2) {
      // Repeated separator: only valid as thousands grouping ("1.234.567").
      if (parts[0].length > 3 || parts[0].startsWith('0') || parts.slice(1).some((g) => g.length !== 3)) return null
      normalized = parts.join('')
    } else {
      const [head, tail] = parts
      // "1,234" / "1.234": thousands or decimals? Unknown — except a leading zero ("0,500").
      if (tail.length === 3 && head.length <= 3 && head !== '0') return null
      normalized = `${head}.${tail}`
    }
  }
  const value = Number(normalized)
  return Number.isFinite(value) ? value : null
}

function tokenize(source: string): Token[] | null {
  const tokens: Token[] = []
  let i = 0
  while (i < source.length) {
    const ch = source[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    if (/\d/.test(ch)) {
      let j = i
      while (j < source.length && /[\d.,]/.test(source[j])) j++
      // A trailing "." or "," is punctuation ("2 + 3."), not part of the number.
      let literal = source.slice(i, j)
      while (/[.,]$/.test(literal)) {
        literal = literal.slice(0, -1)
        j--
      }
      const value = parseNumberLiteral(literal)
      if (value === null) return null
      tokens.push({ kind: 'num', value })
      i = j
      continue
    }
    if (ch === '.' || ch === ',') {
      // ".5" / ",5" — only when a digit follows and nothing numeric precedes.
      if (!/\d/.test(source[i + 1] ?? '')) return null
      let j = i + 1
      while (j < source.length && /\d/.test(source[j])) j++
      tokens.push({ kind: 'num', value: Number(`0.${source.slice(i + 1, j)}`) })
      i = j
      continue
    }
    if (CHAR_OPS[ch]) {
      tokens.push(CHAR_OPS[ch])
      i++
      continue
    }
    if (/\p{L}/u.test(ch)) {
      let j = i
      while (j < source.length && /\p{L}/u.test(source[j])) j++
      const word = source.slice(i, j)
      const previous = tokens[tokens.length - 1]
      if (word === 'de' || word === 'of') {
        // Only "N% of M" — a bare "de" is just a word.
        if (!previous || previous.kind !== 'op' || previous.value !== '%') return null
        tokens.push({ kind: 'op', value: 'of' })
      } else if (WORDS[word]) {
        tokens.push(WORDS[word])
      } else {
        return null
      }
      i = j
      continue
    }
    return null
  }
  return tokens
}

interface Parsed {
  value: number
  /** True for a literal written as "N%" — drives "200 + 10%" and "10% of 200". */
  percent?: boolean
}

class Parser {
  private pos = 0
  private depth = 0
  private operators = 0
  constructor(private readonly tokens: Token[]) {}

  run(): { value: number; operators: number } | null {
    const result = this.additive()
    if (!result || this.pos !== this.tokens.length) return null
    return { value: result.value, operators: this.operators }
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos]
  }

  private isOp(value: string): boolean {
    const t = this.peek()
    return t?.kind === 'op' && t.value === value
  }

  private additive(): Parsed | null {
    let left = this.multiplicative()
    if (!left) return null
    while (this.isOp('+') || this.isOp('-')) {
      const sign = (this.peek() as { value: string }).value
      this.pos++
      this.operators++
      const right = this.multiplicative()
      if (!right) return null
      // "200 + 10%" reads as 200 plus ten percent OF 200 — the calculator convention.
      const rhs: number = right.percent && !left.percent ? left.value * right.value : right.value
      left = { value: sign === '+' ? left.value + rhs : left.value - rhs }
    }
    return left
  }

  private multiplicative(): Parsed | null {
    let left = this.unary()
    if (!left) return null
    while (this.isOp('*') || this.isOp('/') || this.isOp('of')) {
      const op = (this.peek() as { value: string }).value
      this.pos++
      this.operators++
      const right = this.unary()
      if (!right) return null
      if (op === '/') {
        if (right.value === 0) return null
        left = { value: left.value / right.value }
      } else {
        left = { value: left.value * right.value }
      }
    }
    return left
  }

  private unary(): Parsed | null {
    if (this.isOp('-') || this.isOp('+')) {
      const sign = (this.peek() as { value: string }).value
      this.pos++
      const inner = this.unary()
      if (!inner) return null
      return { value: sign === '-' ? -inner.value : inner.value, percent: inner.percent }
    }
    return this.power()
  }

  private power(): Parsed | null {
    const base = this.postfix()
    if (!base) return null
    if (this.isOp('^')) {
      this.pos++
      this.operators++
      const exponent = this.unary() // right-associative, allows 2^-1
      if (!exponent) return null
      const value = Math.pow(base.value, exponent.value)
      return Number.isFinite(value) ? { value } : null
    }
    return base
  }

  private postfix(): Parsed | null {
    const primary = this.primary()
    if (!primary) return null
    if (this.isOp('%')) {
      this.pos++
      return { value: primary.value / 100, percent: true }
    }
    return primary
  }

  private primary(): Parsed | null {
    const token = this.peek()
    if (!token) return null
    if (token.kind === 'num') {
      this.pos++
      return { value: token.value }
    }
    if (token.kind === 'op' && token.value === '(') {
      if (++this.depth > MAX_DEPTH) return null
      this.pos++
      const inner = this.additive()
      if (!inner || !this.isOp(')')) return null
      this.pos++
      this.depth--
      return { value: inner.value }
    }
    return null
  }
}

function formatValue(value: number, locale: MathLocale): string {
  const clean = Number(value.toPrecision(12))
  if (Object.is(clean, -0) || clean === 0) return '0'
  if (Math.abs(clean) >= MAX_PLAIN || Math.abs(clean) < 1e-9) {
    return clean.toExponential().replace('e+', 'e').replace('.', locale === 'pt-BR' ? ',' : '.')
  }
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 10 }).format(clean)
}

/** Source normalization shared by every entry point. */
function normalize(input: string): string | null {
  if (input.length > MAX_INPUT || /[\r\n]/.test(input.trim())) return null
  let text = input.trim().toLowerCase().replace(/[?=!]+$/g, '').replace(/\.+$/g, '').trim()
  text = text.replace(LEAD, '')
  // Unspaced "12-10-2024", "1.2.3", "555-1234": dates, versions and phones, not arithmetic.
  if (/\d-\d/.test(text) || /\d\.\d{1,2}\.\d/.test(text) || /\d\/\d+\/\d/.test(text)) return null
  for (const [pattern, replacement] of PHRASES) text = text.replace(pattern, replacement)
  return text
}

/**
 * Evaluates `input` when it is purely an arithmetic expression, otherwise `null`.
 * Needs at least one operator: a bare "42" is a number, not a question.
 */
export function evaluateExpression(input: string, options?: { locale?: MathLocale }): MathResult | null {
  const locale = options?.locale ?? 'en'
  const text = normalize(input)
  if (!text) return null
  const tokens = tokenize(text)
  if (!tokens || tokens.length < 3) return null
  if (!tokens.some((t) => t.kind === 'num')) return null
  const parser = new Parser(tokens)
  const outcome = parser.run()
  if (!outcome || outcome.operators === 0 || !Number.isFinite(outcome.value)) return null
  return {
    value: outcome.value,
    formatted: formatValue(outcome.value, locale),
    expression: tokens
      .map((t) => (t.kind === 'num' ? formatValue(t.value, locale) : t.value === '*' ? '×' : t.value === '/' ? '÷' : t.value === 'of' ? '×' : t.value))
      .join(' ')
      .replace(/\( /g, '(')
      .replace(/ \)/g, ')')
      .replace(/ %/g, '%'),
  }
}
