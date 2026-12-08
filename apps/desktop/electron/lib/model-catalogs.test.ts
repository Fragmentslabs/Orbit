import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { hfResolveUrl, pinningProblems } from './model-pinning'

/**
 * THE RULE, ENFORCED: every model the app downloads has to be pinned to a commit of its origin
 * and carry its exact size and sha256 (`model-pinning.ts` explains why).
 *
 * Adding a model, changing a revision or editing a number so that it stops following the rule
 * fails here, in CI, instead of failing on a user's machine the day the origin moves.
 *
 * When this test fails for a NEW model: pin it, do not add it to the exceptions. The one
 * exception below exists because its build is published nowhere else.
 */

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/orbit-model-catalogs-test', getAppPath: () => '/tmp/orbit-model-catalogs-test' },
}))
// manifest.ts joins the TTS catalog with `STT_MODELS`; the STT side is checked from catalog.ts below.
vi.mock('./voice/stt', () => ({ STT_MODELS: [] }))

const { STT_MODEL_DEFS, sttFilesOf, SILERO_VAD_URL, SILERO_VAD_BYTES, SILERO_VAD_SHA256 } = await import('./voice/catalog')
const { TTS_ASSETS, ttsAssetUrl } = await import('./voice/manifest')

function expectNoProblems(label: string, problems: string[]): void {
  expect(problems, `${label}: ${problems.join('; ')}`).toEqual([])
}

describe('voice STT models', () => {
  for (const def of STT_MODEL_DEFS) {
    it(`${def.id}: every file is commit-pinned, sized and hashed`, () => {
      expect(def.revision).toMatch(/^[0-9a-f]{40}$/)
      for (const file of sttFilesOf(def)) expectNoProblems(`${def.id}/${file.path}`, pinningProblems(file))
    })
  }
})

describe('voice TTS model (Supertonic)', () => {
  it('every file is commit-pinned, sized and hashed', () => {
    for (const asset of TTS_ASSETS) {
      expectNoProblems(asset.path, pinningProblems({ url: ttsAssetUrl(asset.path), bytes: asset.bytes, sha256: asset.sha256 }))
    }
  })
})

describe('Silero VAD — the single documented exception', () => {
  it('has a mutable URL, so the sha256 is mandatory', () => {
    expectNoProblems(
      'silero_vad.onnx',
      pinningProblems({ url: SILERO_VAD_URL, bytes: SILERO_VAD_BYTES, sha256: SILERO_VAD_SHA256 }, { allowMutableUrl: true }),
    )
  })
})

describe('memory embedding model', () => {
  const manifestPath = path.join(__dirname, 'memory', 'embedding-model.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    repo: string
    revision: string
    files: { path: string; bytes: number; sha256?: string }[]
  }

  it('every file is commit-pinned, sized and hashed', () => {
    expect(manifest.files.length).toBeGreaterThan(0)
    for (const file of manifest.files) {
      const url = hfResolveUrl(manifest.repo, manifest.revision, file.path)
      expectNoProblems(file.path, pinningProblems({ url, bytes: file.bytes, sha256: file.sha256 }))
    }
  })
})

describe('no model download sneaks back to a moving URL', () => {
  const root = path.join(__dirname, '..', '..')
  const sources = [
    'electron/lib/voice/catalog.ts',
    'electron/lib/voice/manifest.ts',
    'electron/lib/memory/embedding.ts',
    'scripts/memory-model.mjs',
  ]

  for (const source of sources) {
    it(`${source} has no branch URL`, () => {
      const text = fs.readFileSync(path.join(root, source), 'utf8')
      expect(text).not.toMatch(/resolve\/main\b/)
    })
  }
})
