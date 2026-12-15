import fs from 'node:fs'

/**
 * The slice of a Hugging Face `tokenizer.json` that mmBERT uses: the Gemma 2 byte-fallback BPE with a
 * Metaspace pre-tokenizer, `<bos>`/`<eos>` around the text and right truncation.
 *
 * It exists because the app ships no JS tokenizer (the memory embedder compiles its own inside a
 * utility process) and `@huggingface/transformers` would add a heavy dependency for one function.
 * Parity with the Hugging Face implementation is pinned by `gemma-bpe-tokenizer.test.ts` against ids
 * produced by transformers.js on the same file.
 *
 * Not implemented, on purpose: the "added tokens" matched inside raw text (`<mask>`, `<start_of_turn>`,
 * HTML-like tags). Spoken commands never contain them, and treating them as plain text is harmless.
 */

const SPACE = '▁' // ▁
const SEP = '\u0000'

interface TokenizerJson {
  model: { vocab: Record<string, number>; merges: ([string, string] | string)[] }
  post_processor?: { special_tokens?: Record<string, { ids: number[] }> }
}

export interface Encoding {
  readonly ids: number[]
}

export class GemmaBpeTokenizer {
  private readonly vocab: Map<string, number>
  private readonly ranks: Map<string, number>
  private readonly bos: number
  private readonly eos: number
  private readonly cache = new Map<string, number[]>()

  private constructor(json: TokenizerJson, private readonly maxLength: number) {
    this.vocab = new Map(Object.entries(json.model.vocab))
    this.ranks = new Map()
    json.model.merges.forEach((merge, rank) => {
      const [a, b] = Array.isArray(merge) ? merge : merge.split(' ')
      this.ranks.set(a + SEP + b, rank)
    })
    const special = json.post_processor?.special_tokens
    this.bos = special?.['<bos>']?.ids[0] ?? this.vocab.get('<bos>') ?? 2
    this.eos = special?.['<eos>']?.ids[0] ?? this.vocab.get('<eos>') ?? 1
  }

  static fromFile(file: string, maxLength = 48): GemmaBpeTokenizer {
    return new GemmaBpeTokenizer(JSON.parse(fs.readFileSync(file, 'utf8')) as TokenizerJson, maxLength)
  }

  static fromJson(json: TokenizerJson, maxLength = 48): GemmaBpeTokenizer {
    return new GemmaBpeTokenizer(json, maxLength)
  }

  encode(text: string): Encoding {
    const body: number[] = []
    for (const piece of this.pieces(text)) body.push(...this.bpe(piece))
    // Truncation counts the two special tokens.
    const room = Math.max(0, this.maxLength - 2)
    return { ids: [this.bos, ...body.slice(0, room), this.eos] }
  }

  /** Spaces become ▁, one ▁ is prepended, and the string is cut before each run of ▁ (Metaspace, split). */
  private pieces(text: string): string[] {
    if (!text) return []
    let s = text.replaceAll(' ', SPACE)
    if (!s.startsWith(SPACE)) s = SPACE + s
    const out: string[] = []
    let current = ''
    let previous = ''
    for (const ch of s) {
      // A run of ▁ stays glued to the word after it ("▁▁▁word"), as in the Hugging Face split.
      if (ch === SPACE && current && previous !== SPACE) {
        out.push(current)
        current = ''
      }
      current += ch
      previous = ch
    }
    if (current) out.push(current)
    return out
  }

  private bpe(piece: string): number[] {
    const cached = this.cache.get(piece)
    if (cached) return cached
    // Characters missing from the vocabulary become one `<0xHH>` token per UTF-8 byte.
    let symbols: string[] = []
    for (const ch of piece) {
      if (this.vocab.has(ch)) symbols.push(ch)
      else for (const byte of Buffer.from(ch, 'utf8')) symbols.push(`<0x${byte.toString(16).toUpperCase().padStart(2, '0')}>`)
    }
    for (;;) {
      let best = -1
      let bestRank = Infinity
      for (let i = 0; i < symbols.length - 1; i++) {
        const rank = this.ranks.get(symbols[i] + SEP + symbols[i + 1])
        if (rank !== undefined && rank < bestRank) {
          bestRank = rank
          best = i
        }
      }
      if (best < 0) break
      symbols = [...symbols.slice(0, best), symbols[best] + symbols[best + 1], ...symbols.slice(best + 2)]
    }
    const unk = this.vocab.get('<unk>') ?? 3
    const ids = symbols.map((s) => this.vocab.get(s) ?? unk)
    if (this.cache.size < 2000) this.cache.set(piece, ids)
    return ids
  }
}
