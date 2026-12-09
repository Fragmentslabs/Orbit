/**
 * Answers as the model really writes them, for tests of what the voice says. Each one holds the
 * things that went wrong in real calls: fenced blocks whose content arrives after the fence, table
 * rows, numbered references, links, dots inside words, long sections.
 *
 * `silent` are fragments that exist on screen and must NEVER be heard; `heard` are fragments that
 * must be (the opening of each section).
 */
export interface AnswerFixture {
  readonly name: string
  readonly text: string
  readonly silent: readonly string[]
  readonly heard: readonly string[]
  /** Upper bound of words the call may speak for this answer. */
  readonly maxWords?: number
}

const filler = (word: string, count: number): string => Array.from({ length: count }, () => word).join(' ')

export const ANSWER_FIXTURES: readonly AnswerFixture[] = [
  {
    name: 'short answer goes whole',
    text: 'Abre às oito e fecha às dez. No domingo não abre.',
    silent: [],
    heard: ['Abre às oito e fecha às dez.', 'No domingo não abre.'],
  },
  {
    name: 'mermaid diagram',
    text:
      'Esse é o fluxo de login:\n\n```mermaid\ngraph TD\n  A[Usuário] -->|envia| B(Servidor)\n  B --> C{"Válido?"}\n  C -->|sim| D[Sessão]\n```\n\nO servidor valida e abre a sessão.',
    silent: ['graph', '-->', 'mermaid', 'Servidor)', '{"', 'TD'],
    heard: ['Esse é o fluxo de login', 'O servidor valida e abre a sessão'],
  },
  {
    name: 'orbit-ui component with JSON',
    text:
      'Aqui estão os números:\n\n```orbit-ui\n{"type":"table","columns":["Artista","Nota"],"rows":[["Teto","8.5"],["Matuê","9.0"]]}\n{"type":"stats","items":[{"label":"Fãs","value":"2.1M"}]}\n```\n\nO Matuê tem a maior nota.',
    silent: ['orbit-ui', '{"type"', 'columns', 'rows', '"label"', '2.1M'],
    heard: ['Aqui estão os números', 'O Matuê tem a maior nota'],
  },
  {
    name: 'markdown table',
    text:
      'Comparei os dois planos:\n\n| Plano | Preço |\n|---|---|\n| Free | 0 |\n| Pro | 29 |\n\nO Pro compensa se você usa todo dia.',
    silent: ['|', '---', 'Plano', 'Preço'],
    heard: ['Comparei os dois planos', 'O Pro compensa se você usa todo dia'],
  },
  {
    name: 'numbered references and links',
    text:
      'Michael Jackson (1958–2009) foi um cantor norte-americano, o "Rei do Pop" ([Biography](https://www.biography.com/musicians/michael-jackson)).\n\nEle era o oitavo de dez filhos [1](https://www.nytimes.com/interactive/projects/cp/obituaries/archives/michael-jackson) [2](https://www.theguardian.com/music/2009/jun/26/michael-jackson-obituary).\n\nhttps://www.britannica.com/biography/Michael-Jackson-American-entertainer\n\nFontes: [1] e [2, 3].',
    silent: ['https', 'www.', '.com', '[1]', '[2', 'nytimes', 'theguardian', 'britannica', 'link'],
    heard: ['Michael Jackson', 'Rei do Pop', 'oitavo de dez filhos'],
  },
  {
    name: 'long answer with sections is heard as its openings',
    text:
      `Depende de qual Teto você quer dizer, são dois bem conhecidos. ${filler('detalhe', 60)}.\n\n` +
      `**Kasane Teto** é uma cantora virtual japonesa criada em 2008. ${filler('historia', 60)}.\n\n` +
      `**Teto** é o rapper brasileiro Clériton Sávio Santos Silva, de Jacobina. ${filler('carreira', 60)}.\n\n` +
      `Qual dos dois você quis dizer?`,
    silent: ['detalhe', 'historia', 'carreira', '**'],
    heard: ['Depende de qual Teto', 'Kasane Teto é uma cantora virtual japonesa', 'Teto é o rapper brasileiro', 'Qual dos dois você quis dizer'],
    maxWords: 140,
  },
  {
    name: 'list with sources at the end',
    text:
      '- **Thriller** (1982) foi o álbum mais vendido da história.\n- **Billie Jean** (1983) trouxe o moonwalk.\n- **Beat It** (1983) tem guitarra de Eddie Van Halen.\n\nFotos: Getty Images, UOL e ArtsEdge NJ — de outras pessoas, só para referência.',
    silent: ['**', '- '],
    heard: ['Thriller', 'Billie Jean', 'Beat It'],
  },
  {
    name: 'numbered list',
    text: 'Veja os passos:\n1. Como tudo começou em 1958.\n2. A fama veio depois.\n10. Último item.\n',
    // The numbers of the list are formatting: "um." and "dois." must not be heard as sentences.
    silent: ['um.', 'dois.', '10'],
    heard: ['Veja os passos', 'Como tudo começou', 'A fama veio depois', 'Último item'],
  },
  {
    name: 'dots inside words, decimals and versions',
    text: 'Veja em www.exemplo.com.br/a.b que a versão 3.5 saiu em v2.3.1, com 3.5 milhões de cópias. Fim.',
    silent: ['www.', '.com.br'],
    heard: ['Veja em', 'milhões de cópias', 'Fim'],
  },
]

/** Cuts `text` into streaming deltas of `size` characters (0 = a single delta). */
export function streamIn(text: string, size: number): string[] {
  if (size <= 0) return [text]
  return text.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')) ?? [text]
}

/** Generated answers for property tests: random sequences of the tokens that have broken the voice. */
function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

const TOKENS = [
  'Ele nasceu em 1958. ', 'Isso é importante! ', 'Será? ', 'Veja www.exemplo.com.br/a.b hoje. ', 'versão 3.5 e v2.3.1 ', 'biography.com/musicians/x ',
  '\n', '\n\n', '\n```mermaid\ngraph TD\n  A-->B(" ok ")\n```\n', '`código`', '\n| a | b |\n', '|---|---|\n', '\n- item um\n', '\n1. outro\n',
  '**negrito** ', '[1](https://x.com/a) ', '[Fonte](https://x.com/b) ', '[2, 3] ', 'texto comum sem pontuação ', 'palavra '.repeat(14), ': ', '; ', '… ', 'Dr. Silva chegou. ',
]

function generate(rand: () => number): string {
  const count = 2 + Math.floor(rand() * 22)
  return Array.from({ length: count }, () => TOKENS[Math.floor(rand() * TOKENS.length)]).join('')
}

function chunked(text: string, rand: () => number): string[] {
  const pieces: string[] = []
  for (let at = 0; at < text.length; ) {
    const size = 1 + Math.floor(rand() * 12)
    pieces.push(text.slice(at, at + size))
    at += size
  }
  return pieces
}


export function generatedAnswers(seed: number, count: number): { text: string; pieces: string[] }[] {
  const rand = random(seed)
  return Array.from({ length: count }, () => {
    const text = generate(rand)
    return { text, pieces: chunked(text, rand) }
  })
}
