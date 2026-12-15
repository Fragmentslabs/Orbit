import fs from "node:fs"
import path from "node:path"
import { SherpaKwsDetector } from "../adapters/sherpa-kws-detector.ts"
import type { WakeWordDetector } from "../ports/wake-word-detector.ts"

export const root = path.resolve(import.meta.dirname, "../..")
const zhen = path.join(root, "models/sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20")
const giga = path.join(root, "models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01")

/**
 * Spellings of "Orbit", one list per candidate.
 *  - zh-en model: ARPAbet phones (the model's own English lexicon, en.phone, lists ORBIT = AO1 R B AH0 T).
 *  - gigaspeech model: BPE pieces produced by the model's bpe.model (scripts/bpe_tokens.py).
 * The pt-BR variants are hand-written guesses of how a Brazilian speaker says it
 * ("ór-bi-tchi"/"ór-bit"), since the models have no Portuguese lexicon.
 */
export const KEYWORD_VARIANTS = {
  "zhen-en": ["AO1 R B AH0 T", "AO1 R B IH0 T"],
  "zhen-pt": ["AO1 R B IH0 CH IY0", "AO1 R B IY0 CH IY0"],
  "zhen-all": ["AO1 R B AH0 T", "AO1 R B IH0 T", "AO1 R B IH0 CH IY0", "AO1 R B IY0 CH IY0"],
  "giga-en": ["▁OR B IT", "▁OR ▁BI T"],
  "giga-all": ["▁OR B IT", "▁OR ▁BI T", "▁OR B I T E", "▁OR ▁BI T E"],
  // Added after decoding the Supertonic pt voices with the model as a plain ASR (scripts/probe-decode.ts):
  // Brazilian "bit" ends in a "tchi" affricate and the model hears "BE A CH" / "BI CH".
  "giga-pt": ["▁OR B IT", "▁OR ▁BI T", "▁OR B I T E", "▁OR ▁BI T E", "▁OR ▁BE A CH", "▁OR B E A CH", "▁OR ▁BI CH", "▁OR B I CH"],
} as const
export type VariantSet = keyof typeof KEYWORD_VARIANTS

export interface SherpaCandidate {
  family: "sherpa"
  model: "zhen" | "giga"
  chunk?: 8 | 16
  variants: VariantSet
}

function zhenFiles(chunk: 8 | 16, int8: boolean) {
  const c = `epoch-13-avg-2-chunk-${chunk}-left-64`
  const q = int8 ? ".int8" : ""
  return {
    encoder: path.join(zhen, `encoder-${c}${q}.onnx`),
    decoder: path.join(zhen, `decoder-${c}.onnx`),
    joiner: path.join(zhen, `joiner-${c}${q}.onnx`),
    tokens: path.join(zhen, "tokens.txt"),
  }
}
function gigaFiles(int8: boolean) {
  const c = "epoch-12-avg-2-chunk-16-left-64"
  const q = int8 ? ".int8" : ""
  return {
    encoder: path.join(giga, `encoder-${c}${q}.onnx`),
    decoder: path.join(giga, `decoder-${c}${q}.onnx`),
    joiner: path.join(giga, `joiner-${c}${q}.onnx`),
    tokens: path.join(giga, "tokens.txt"),
  }
}

export interface BuildOptions {
  threshold: number
  boost: number
  int8?: boolean
  numTrailingBlanks?: number
}

export function buildSherpa(c: SherpaCandidate, o: BuildOptions): WakeWordDetector {
  const int8 = o.int8 ?? true
  const model = c.model === "zhen" ? zhenFiles(c.chunk ?? 16, int8) : gigaFiles(int8)
  for (const f of Object.values(model)) if (!fs.existsSync(f)) throw new Error(`missing model file ${f} (run npm run download)`)
  return new SherpaKwsDetector({
    id: `sherpa-kws:${c.model}:${c.variants}:chunk${c.chunk ?? 16}${int8 ? ":int8" : ""}:t${o.threshold}:b${o.boost}`,
    model,
    keywordLines: KEYWORD_VARIANTS[c.variants].map((v) => `${v} @orbit`),
    keywordsScore: o.boost,
    keywordsThreshold: o.threshold,
    numTrailingBlanks: o.numTrailingBlanks ?? 1,
  })
}

/** Names accepted on the command line of scripts/eval.ts. */
export const SHERPA_CANDIDATES: Record<string, SherpaCandidate> = {
  "zhen-en": { family: "sherpa", model: "zhen", chunk: 16, variants: "zhen-en" },
  "zhen-all": { family: "sherpa", model: "zhen", chunk: 16, variants: "zhen-all" },
  "zhen-all-c8": { family: "sherpa", model: "zhen", chunk: 8, variants: "zhen-all" },
  "giga-en": { family: "sherpa", model: "giga", variants: "giga-en" },
  "giga-all": { family: "sherpa", model: "giga", variants: "giga-all" },
  "giga-pt": { family: "sherpa", model: "giga", variants: "giga-pt" },
}
