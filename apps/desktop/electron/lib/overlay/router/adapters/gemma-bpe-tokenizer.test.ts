import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import fixture from '../fixtures/mmbert-token-parity.json'
import { GemmaBpeTokenizer } from './gemma-bpe-tokenizer'

/** Real file, present only on a machine that has the PoC weights or the downloaded model. */
const TOKENIZER_FILE = process.env.ORBIT_ROUTER_MODEL_DIR ? `${process.env.ORBIT_ROUTER_MODEL_DIR}/tokenizer.json` : null
const haveFile = TOKENIZER_FILE !== null && fs.existsSync(TOKENIZER_FILE)

describe('GemmaBpeTokenizer (tiny vocabulary)', () => {
  const tok = GemmaBpeTokenizer.fromJson({
    model: {
      vocab: { '<pad>': 0, '<eos>': 1, '<bos>': 2, '<unk>': 3, '▁': 4, a: 5, b: 6, '▁a': 7, '▁ab': 8, '<0xC3>': 9, '<0xA7>': 10 },
      merges: [['▁', 'a'], ['▁a', 'b']],
    },
  })

  it('wraps ids in bos/eos and prepends one ▁', () => {
    expect(tok.encode('ab').ids).toEqual([2, 8, 1])
    expect(tok.encode('').ids).toEqual([2, 1])
  })

  it('splits at spaces and falls back to bytes for unknown characters', () => {
    expect(tok.encode('a b').ids).toEqual([2, 7, 4, 6, 1])
    expect(tok.encode('ç').ids).toEqual([2, 4, 9, 10, 1])
  })

  it('truncates the body so that the special tokens still fit', () => {
    const short = GemmaBpeTokenizer.fromJson({ model: { vocab: { '<eos>': 1, '<bos>': 2, '<unk>': 3, '▁': 4, a: 5 }, merges: [] } }, 5)
    expect(short.encode('aaaaaaaa').ids).toEqual([2, 4, 5, 5, 1])
  })
})

describe.skipIf(!haveFile)('GemmaBpeTokenizer parity with transformers.js on the real mmBERT tokenizer', () => {
  it('produces the same ids for every fixture sentence', () => {
    const tok = GemmaBpeTokenizer.fromFile(TOKENIZER_FILE as string)
    for (const row of fixture as { text: string; ids: number[] }[]) {
      expect(tok.encode(row.text).ids, JSON.stringify(row.text)).toEqual(row.ids)
    }
  })
})
