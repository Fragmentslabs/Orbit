import { normalize, similarity, tokens } from './text'

/** An installed application, as the platform catalog describes it. */
export interface InstalledApp {
  /** Display name without the extension ("Visual Studio Code"). */
  readonly name: string
  /** macOS bundle id, Windows package/exe or Linux desktop id; null when unknown. */
  readonly bundleId: string | null
  /** Where it lives, handed back to the opener untouched. */
  readonly path: string
  /** Other names people use for it (a Linux GenericName, the unlocalized name). Matched like the name. */
  readonly aliases?: readonly string[]
}

export type AppMatch =
  | { kind: 'match'; app: InstalledApp; score: number }
  | { kind: 'ambiguous'; options: InstalledApp[] }
  | { kind: 'none' }

/** Lowest score at which a spoken name counts as an installed app. */
export const APP_MATCH_THRESHOLD = 0.85
/** Two apps closer than this are indistinguishable: the person is asked which one. */
export const APP_AMBIGUITY_GAP = 0.06

const OPEN_VERB =
  /^(?:(?:quero|queria|preciso|vamos|vai|pode|poderia|consegue|gostaria de|vou querer|i want to|i need to|can you|could you|please|por favor)\s+)*(?:abre|abra|abrir|abri|open|launch|inicia|iniciar|start|executa|executar|roda|rodar|lanca|lancar|run)\b\s*/
const FILLER_LEAD = /^(?:(?:orbit|ei|hey|oi|ok|entao|please|por favor|pf)\s+)+/
const FILLER_TAIL = /\s+(?:por favor|pra mim|para mim|agora|agora mesmo|now|please|for me|right now|ai|ae)$/
const ARTICLE = /^(?:(?:o|a|os|as|um|uma|the|my|meu|minha)\s+)+/
const KIND_WORD = /^(?:(?:app|aplicativo|aplicacao|programa|application|program)\s+)+(?:(?:do|da|de|of)\s+)?/
const MULTI_STEP = /\b(e|and|then|depois|tambem|also|entao|que|para|to|pra|with|com|em)\b/
const LOOKS_LIKE_URL = /(https?|www)\b|\.(com|org|net|io|dev|app|br|gov|edu)\b/

/**
 * The application name a "open X" sentence asks for, or `null` when the sentence is not a plain
 * request to open one thing. `verbal` says whether an opening verb was found: without one the
 * caller must demand an exact name, not a fuzzy one.
 *
 * Sentences that chain actions ("abre o figma e cria um frame"), carry a purpose ("abre o chrome
 * para pesquisar") or look like an address are refused here, so they reach the chat intact.
 */
export function extractOpenTarget(utterance: string): { phrase: string; verbal: boolean } | null {
  let text = normalize(utterance)
  text = text.replace(FILLER_LEAD, '').replace(FILLER_TAIL, '').trim()
  if (!text || LOOKS_LIKE_URL.test(text)) return null
  const verb = OPEN_VERB.exec(text)
  let rest = verb ? text.slice(verb[0].length) : text
  rest = rest.replace(ARTICLE, '').replace(KIND_WORD, '').replace(ARTICLE, '').trim()
  if (!rest) return null
  const words = tokens(rest)
  if (words.length > 4) return null
  if (words.some((w, i) => i > 0 && MULTI_STEP.test(w))) return null
  return { phrase: rest, verbal: Boolean(verb) }
}

/** Spoken or localized names that the file system does not carry. Keys and values are normalized. */
const ALIASES: Record<string, string[]> = {
  'visual studio code': ['vscode', 'vs code', 'vi es code', 'code', 'v s code'],
  'google chrome': ['chrome', 'crome'],
  notes: ['notas', 'bloco de notas'],
  calendar: ['calendario', 'agenda'],
  calculator: ['calculadora'],
  messages: ['mensagens'],
  maps: ['mapas'],
  photos: ['fotos'],
  music: ['musica'],
  reminders: ['lembretes'],
  'activity monitor': ['monitor de atividade'],
  terminal: ['terminal', 'console'],
  'whatsapp': ['whats app', 'zap', 'whatsapp'],
  'microsoft word': ['word'],
  'microsoft excel': ['excel'],
  'microsoft powerpoint': ['powerpoint', 'power point'],
}

interface Form {
  readonly form: string
  readonly app: InstalledApp
  readonly alias: boolean
}

/** Fuzzy lookup of a (possibly mis-transcribed) application name in the installed apps. */
export class AppIndex {
  private readonly forms: Form[] = []

  constructor(apps: readonly InstalledApp[]) {
    for (const app of apps) {
      const name = normalize(app.name)
      if (!name) continue
      this.forms.push({ form: name, app, alias: false })
      for (const alias of ALIASES[name] ?? []) this.forms.push({ form: alias, app, alias: true })
      for (const own of app.aliases ?? []) {
        const form = normalize(own)
        if (form && form !== name) this.forms.push({ form, app, alias: true })
      }
    }
  }

  get size(): number {
    return new Set(this.forms.map((f) => f.app.path)).size
  }

  match(phrase: string, options: { exact?: boolean } = {}): AppMatch {
    const query = normalize(phrase)
    if (!query) return { kind: 'none' }
    const compact = query.replace(/ /g, '')
    const best = new Map<string, { app: InstalledApp; score: number }>()
    for (const { form, app } of this.forms) {
      const score = scoreForm(query, compact, form)
      if (score < (options.exact ? 1 : APP_MATCH_THRESHOLD)) continue
      const key = `${app.bundleId ?? ''}|${app.path}`
      const previous = best.get(key)
      if (!previous || score > previous.score) best.set(key, { app, score })
    }
    const ranked = [...best.values()].sort((a, b) => b.score - a.score)
    if (ranked.length === 0) return { kind: 'none' }
    const [first, second] = ranked
    if (second && first.score - second.score < APP_AMBIGUITY_GAP) {
      return { kind: 'ambiguous', options: ranked.filter((r) => first.score - r.score < APP_AMBIGUITY_GAP).slice(0, 4).map((r) => r.app) }
    }
    return { kind: 'match', app: first.app, score: first.score }
  }
}

function scoreForm(query: string, compact: string, form: string): number {
  if (query === form) return 1
  const formCompact = form.replace(/ /g, '')
  if (compact === formCompact) return 0.98
  // Short names are exact-only: "x", "ai" or "tv" must not match through one wrong letter.
  if (formCompact.length <= 3) return 0
  let score = Math.max(similarity(query, form), similarity(compact, formCompact))
  const queryTokens = tokens(query)
  const formTokens = tokens(form)
  // "chrome" for "google chrome": every spoken word is in the name, which then is the longer one.
  if (queryTokens.length < formTokens.length && queryTokens.every((w) => formTokens.includes(w)) && query.length >= 4) {
    score = Math.max(score, 0.8 + 0.1 * (queryTokens.length / formTokens.length) + 0.02)
  }
  return score
}
