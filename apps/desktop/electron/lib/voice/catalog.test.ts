import { describe, expect, it } from 'vitest'

import {
  fileNameOf,
  getSttModel,
  modelsForEngine,
  PARAKEET_FILES,
  SILERO_VAD_BYTES,
  STT_MODEL_DEFS,
  sttFilesOf,
} from './catalog'

/**
 * The catalog is not decoration: the core downloader only considers a model installed when
 * every file's size matches EXACTLY. A repeated id, a missing file or a `bytes` that does not
 * add up break the download in a silent way (it downloads and never becomes "installed").
 * These tests close those invariants; the origin rules (pinned commit, sha256) live in
 * `../model-catalogs.test.ts`.
 */

describe('STT_MODEL_DEFS', () => {
  it('has the combined models: whisper tiny/base/small/medium/large-v3-turbo + parakeet + cohere', () => {
    expect(STT_MODEL_DEFS.map((m) => m.id)).toEqual([
      'cohere-transcribe-2.0-nano',
      'whisper-tiny',
      'whisper-base',
      'whisper-small',
      'whisper-medium',
      'whisper-large-v3-turbo',
      'parakeet-tdt-0.6b-v3',
    ])
  })

  it('ids are unique and not empty', () => {
    const ids = STT_MODEL_DEFS.map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id.length).toBeGreaterThan(0)
  })

  it('every model has files, each with a name and an extension', () => {
    for (const def of STT_MODEL_DEFS) {
      expect(def.files.length).toBeGreaterThan(0)
      for (const file of def.files) expect(file.path).toMatch(/\.[a-z0-9]+$/)
    }
    expect(fileNameOf(getSttModel('whisper-tiny')!)).toBe('ggml-tiny.bin')
  })

  it('bytes is the sum of the files (and each file has an exact positive size)', () => {
    for (const def of STT_MODEL_DEFS) {
      expect(def.bytes).toBe(def.files.reduce((sum, file) => sum + file.bytes, 0))
      for (const file of def.files) {
        expect(Number.isInteger(file.bytes)).toBe(true)
        expect(file.bytes).toBeGreaterThan(0)
      }
    }
  })

  it('every model declares languages, with pt among them', () => {
    for (const def of STT_MODEL_DEFS) {
      expect(def.langs.length).toBeGreaterThan(0)
      expect(def.langs).toContain('pt')
    }
  })

  it('classifies each model into a known engine', () => {
    for (const def of STT_MODEL_DEFS) {
      expect(['whisper', 'parakeet', 'cohere']).toContain(def.engine)
    }
    expect(modelsForEngine('whisper')).toHaveLength(5)
    expect(modelsForEngine('parakeet')).toHaveLength(1)
    expect(modelsForEngine('cohere')).toHaveLength(1)
  })

  it('Parakeet and Cohere are the models that need preparing (the VAD); only Parakeet is multi-file', () => {
    expect(STT_MODEL_DEFS.filter((m) => m.prepare).map((m) => m.id)).toEqual(['cohere-transcribe-2.0-nano', 'parakeet-tdt-0.6b-v3'])
    const cohere = getSttModel('cohere-transcribe-2.0-nano')!
    expect(cohere.files.map((f) => f.path)).toEqual(['cohere-transcribe-2.0-nano-Q8_0.gguf'])
    expect(cohere.langs).toContain('auto')
    expect(cohere.langs).toContain('pt')
    const parakeet = getSttModel('parakeet-tdt-0.6b-v3')!
    expect(parakeet.files.map((f) => f.path.split('/').pop()).sort()).toEqual([...PARAKEET_FILES].sort())
    for (const def of modelsForEngine('whisper')) expect(def.files).toHaveLength(1)
  })

  it('the whisper models come from ggerganov/whisper.cpp, at a commit, and cite sha256', () => {
    for (const def of modelsForEngine('whisper')) {
      expect(def.repo).toBe('ggerganov/whisper.cpp')
      const [file] = sttFilesOf(def)
      expect(file.url).toBe(`https://huggingface.co/ggerganov/whisper.cpp/resolve/${def.revision}/${file.path}`)
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/)
    }
  })
})

describe('getSttModel', () => {
  it('finds by id and returns null for unknown/empty', () => {
    expect(getSttModel('whisper-base')?.bytes).toBe(147951465)
    expect(getSttModel('nao-existe')).toBeNull()
    expect(getSttModel(null)).toBeNull()
    expect(getSttModel('')).toBeNull()
  })
})

describe('constantes do Parakeet', () => {
  it('the Silero VAD has a declared size (checked on disk)', () => {
    expect(SILERO_VAD_BYTES).toBe(643854)
  })
})
