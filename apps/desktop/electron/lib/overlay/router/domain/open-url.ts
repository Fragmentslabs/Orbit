import { KNOWN_SITES } from './known-sites'
import { normalize, tokens } from './text'

/** What the person asked to open. `url` is always an absolute, validated http(s) address. */
export interface UrlTarget {
  readonly url: string
  /** The known-site name it came from ("youtube"), or null for an address that was spelled out. */
  readonly site: string | null
  /** Host shown in the result line. */
  readonly host: string
  /** Whether an opening verb was found; rules only trust verbal sentences. */
  readonly verbal: boolean
}

const MAX_URL_CHARS = 200
const FILLER_LEAD = /^(?:(?:orbit|ei|hey|oi|ok|entao|please|por favor|pf)\s+)+/
const FILLER_TAIL = /\s+(?:por favor|pra mim|para mim|agora|agora mesmo|now|please|for me|right now|ai|ae)$/
const WANT = /^(?:(?:quero|queria|preciso|vamos|pode|poderia|consegue|gostaria de|i want to|i need to|can you|could you|please|por favor)\s+)*/
const VERB =
  /^(?:abre|abra|abrir|open|vai para|va para|vai pro|ir para|ir pro|go to|visita|visitar|visit|acessa|acessar|access|entra no|entra na|entra em|navega para|navigate to|me leva para|take me to)\b\s*/
const ARTICLE = /^(?:(?:o|a|os|as|um|uma|the|my|meu|minha)(?:\s+|$))+/
const KIND = /^(?:(?:site|website|pagina|page|web)(?:\s+|$))+(?:(?:do|da|de|of)(?:\s+|$))?/

function strip(text: string): { rest: string; verbal: boolean } {
  let t = text.replace(FILLER_LEAD, '').replace(FILLER_TAIL, '').trim()
  t = t.replace(WANT, '')
  const verb = VERB.exec(t)
  let rest = verb ? t.slice(verb[0].length) : t
  rest = rest.replace(ARTICLE, '').replace(KIND, '').replace(ARTICLE, '').trim()
  return { rest, verbal: Boolean(verb) }
}

/**
 * Validates an address a person spelled out. Only http and https, a plain ASCII host with a real
 * top-level domain (no IP literal, no `localhost`, no credentials, no odd port), no whitespace or
 * control characters. Returns the normalized href, or null.
 */
export function validateWebUrl(candidate: string): string | null {
  const raw = candidate.trim()
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (!raw || raw.length > MAX_URL_CHARS || /[\s\u0000-\u001f\u007f<>"'`\\^{|}]/.test(raw)) return null
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw)
  // "github.com:8080" has no scheme; "javascript:alert(1)" and "file:///x" do and are refused.
  if (scheme && !/^https?$/i.test(scheme[1]) && raw.slice(scheme[0].length).startsWith('//')) return null
  if (scheme && !/^https?$/i.test(scheme[1]) && !/^[a-z0-9.-]+:\d+(?:\/|$)/i.test(raw)) return null
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username || url.password) return null
  if (url.port && url.port !== '80' && url.port !== '443') return null
  const host = url.hostname.toLowerCase()
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}$/.test(host) || host.startsWith('xn--') || host.includes('.xn--') || host.includes('..')) return null
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return null
  return url.href
}

/**
 * The page a "open <site>" sentence asks for, re-derived from the text alone, or null when it is
 * not clearly that: an explicit address must be the ONLY thing in the sentence besides the verb, and
 * a site name has to be on `KNOWN_SITES`. Anything else ("abre o youtube e toca uma música",
 * "abre o site da minha empresa") is left to the chat.
 */
export function parseOpenUrl(utterance: string): UrlTarget | null {
  const original = utterance.trim()
  if (!original) return null

  // An address spelled out: exactly one URL-looking token, the rest only verb and filler.
  const parts = original.split(/\s+/)
  const urlish = parts.filter((part) => /^https?:\/\//i.test(part) || /^[\w-]+(?:\.[\w-]+)*\.[a-z]{2,24}(?::\d+)?(?:[/?#]\S*)?[.,!?;]?$/i.test(part))
  if (urlish.length > 1) return null
  if (urlish.length === 1) {
    const token = urlish[0].replace(/[.,!?;]+$/, '')
    const others = normalize(parts.filter((part) => part !== urlish[0]).join(' '))
    const { rest, verbal } = strip(others)
    if (rest) return null
    const url = validateWebUrl(token)
    if (!url) return null
    return { url, site: null, host: new URL(url).hostname.replace(/^www\./, ''), verbal }
  }

  const { rest, verbal } = strip(normalize(original))
  if (!rest || tokens(rest).length > 3) return null
  const known = KNOWN_SITES[rest]
  if (!known) return null
  return { url: known, site: rest, host: new URL(known).hostname.replace(/^www\./, ''), verbal }
}
