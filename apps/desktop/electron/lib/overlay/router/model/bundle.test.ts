import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RouterBundleError, ROUTER_BUNDLE_META, bundleRouterModel, printChecksums, resolveSource } from './bundle.mjs'

const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const MODEL = 'model bytes'
const TOKENIZER = 'tokenizer bytes'

let tmp: string
let src: string
let dest: string
const logs: string[] = []
const log = (m: string) => void logs.push(m)

const manifest = () => ({
  id: 'test-router',
  temperature: 2.45,
  threshold: 0.845,
  maxTokens: 48,
  files: [
    { path: 'onnx/model_int8.onnx', bytes: MODEL.length, sha256: sha(MODEL) },
    { path: 'tokenizer.json', bytes: TOKENIZER.length, sha256: sha(TOKENIZER) },
  ],
})

function writeSource(dir: string, model = MODEL) {
  fs.mkdirSync(path.join(dir, 'onnx'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'onnx', 'model_int8.onnx'), model)
  fs.writeFileSync(path.join(dir, 'tokenizer.json'), TOKENIZER)
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'router-bundle-'))
  src = path.join(tmp, 'src')
  dest = path.join(tmp, 'resources', 'router-model')
  logs.length = 0
})
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe('resolveSource', () => {
  it('prefers the environment over the config file and treats blank as unset', () => {
    expect(resolveSource({ source: '/a' }, { ORBIT_ROUTER_MODEL_SOURCE: '/b' })).toBe('/b')
    expect(resolveSource({ source: '/a' }, {})).toBe('/a')
    expect(resolveSource({ source: '  ' }, {})).toBeNull()
    expect(resolveSource({ source: null }, {})).toBeNull()
  })
})

describe('bundleRouterModel', () => {
  it('copies a local source after verifying size and sha256, and writes the bundle manifest', async () => {
    writeSource(src)
    const result = await bundleRouterModel({ manifest: manifest(), sourceConfig: { source: src }, env: {}, dest, log })
    expect(result.status).toBe('bundled')
    expect(fs.readFileSync(path.join(dest, 'tokenizer.json'), 'utf8')).toBe(TOKENIZER)
    const meta = JSON.parse(fs.readFileSync(path.join(dest, ROUTER_BUNDLE_META), 'utf8'))
    expect(meta.temperature).toBe(2.45)
    expect(meta.files.map((f: { path: string }) => f.path)).toEqual(['onnx/model_int8.onnx', 'tokenizer.json'])
  })

  it('leaves identical files alone on the second run', async () => {
    writeSource(src)
    await bundleRouterModel({ manifest: manifest(), sourceConfig: { source: src }, env: {}, dest, log })
    const again = await bundleRouterModel({ manifest: manifest(), sourceConfig: { source: src }, env: {}, dest, log })
    expect(again.status).toBe('unchanged')
  })

  it('refuses bytes that do not match the pinned checksum, even in a soft build', async () => {
    writeSource(src, 'MODEL bytes') // same length, different content
    for (const soft of [false, true]) {
      await expect(bundleRouterModel({ manifest: manifest(), sourceConfig: { source: src }, env: {}, dest, soft, log })).rejects.toThrow(/does not match/)
    }
    expect(fs.existsSync(dest)).toBe(false)
    expect(fs.existsSync(`${dest}.staging`)).toBe(false)
  })

  it('fails a strict build with a clear message when there is no source', async () => {
    await expect(bundleRouterModel({ manifest: manifest(), sourceConfig: { source: null }, env: {}, dest, log })).rejects.toThrow(/no model source configured/)
  })

  it('skips a soft build with a loud warning when there is no source', async () => {
    const result = await bundleRouterModel({ manifest: manifest(), sourceConfig: { source: null }, env: {}, dest, soft: true, log })
    expect(result.status).toBe('skipped')
    expect(logs.join('\n')).toContain('NOT bundled')
    expect(fs.existsSync(dest)).toBe(false)
  })

  it('treats a missing source file as a build problem', async () => {
    fs.mkdirSync(src)
    await expect(bundleRouterModel({ manifest: manifest(), sourceConfig: { source: src }, env: {}, dest, log })).rejects.toThrow(RouterBundleError)
  })

  it('refuses to bundle while the manifest has no pinned sha256', async () => {
    writeSource(src)
    const unpinned = manifest()
    unpinned.files[0].sha256 = ''
    await expect(bundleRouterModel({ manifest: unpinned, sourceConfig: { source: src }, env: {}, dest, log })).rejects.toThrow(/no sha256/)
    const soft = await bundleRouterModel({ manifest: unpinned, sourceConfig: { source: src }, env: {}, dest, soft: true, log })
    expect(soft.status).toBe('skipped')
  })

  it('downloads from an http(s) base URL and verifies what arrived', async () => {
    const bodies: Record<string, string> = { '/m/onnx/model_int8.onnx': MODEL, '/m/tokenizer.json': TOKENIZER }
    const fetchImpl = (async (url: string) => {
      const body = bodies[new URL(url).pathname]
      return body === undefined ? new Response(null, { status: 404 }) : new Response(body)
    }) as unknown as typeof fetch
    const result = await bundleRouterModel({ manifest: manifest(), sourceConfig: { source: 'https://models.example.test/m/' }, env: {}, dest, fetchImpl, log })
    expect(result.status).toBe('bundled')
    expect(fs.readFileSync(path.join(dest, 'onnx', 'model_int8.onnx'), 'utf8')).toBe(MODEL)

    const bad = (async () => new Response('x')) as unknown as typeof fetch
    await expect(bundleRouterModel({ manifest: manifest(), sourceConfig: { source: 'https://models.example.test/m' }, env: {}, dest: `${dest}2`, fetchImpl: bad, log })).rejects.toThrow(/does not match/)
  })
})

describe('printChecksums', () => {
  it('reports size and sha256 for pinning', async () => {
    writeSource(src)
    const out = await printChecksums(manifest(), src, log)
    expect(out[0]).toEqual({ path: 'onnx/model_int8.onnx', bytes: MODEL.length, sha256: sha(MODEL) })
  })
})
