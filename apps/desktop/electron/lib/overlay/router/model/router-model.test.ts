import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ROUTER_BUNDLE_DIR, ROUTER_BUNDLE_META } from './bundle.mjs'
import { ROUTER_MANIFEST, ROUTER_MODEL_FILE, ROUTER_TOKENIZER_FILE, downloadedRouterModelDir, resolveRouterModel } from './router-model'

let tmp: string
const userData = () => path.join(tmp, 'userData')
const resources = () => path.join(tmp, 'resources')

function put(dir: string, sizes: Record<string, number>) {
  for (const [file, size] of Object.entries(sizes)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), Buffer.alloc(size, 1))
  }
}
const SMALL = { [ROUTER_MODEL_FILE]: 8, [ROUTER_TOKENIZER_FILE]: 4 }
function putBundle() {
  const dir = path.join(resources(), ROUTER_BUNDLE_DIR)
  put(dir, SMALL)
  fs.writeFileSync(
    path.join(dir, ROUTER_BUNDLE_META),
    JSON.stringify({
      files: [
        { path: ROUTER_MODEL_FILE, bytes: 8, sha256: ROUTER_MANIFEST.files[0].sha256 },
        { path: ROUTER_TOKENIZER_FILE, bytes: 4, sha256: ROUTER_MANIFEST.files[1].sha256 },
      ],
    }),
  )
  return dir
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'router-resolve-'))
})
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe('resolveRouterModel', () => {
  it('is missing when nothing is installed and says where a download would go', () => {
    const found = resolveRouterModel({ userDataDir: userData(), resourcesPath: resources(), env: {} })
    expect(found).toEqual({ source: 'missing', dir: downloadedRouterModelDir(userData()), bytes: 0 })
  })

  it('uses the bundled copy when its manifest agrees with the files', () => {
    const dir = putBundle()
    const found = resolveRouterModel({ userDataDir: userData(), resourcesPath: resources(), env: {} })
    expect(found).toEqual({ source: 'bundled', dir, bytes: 12 })
  })

  it('does not trust a bundle with a truncated file or without its manifest', () => {
    const dir = putBundle()
    fs.writeFileSync(path.join(dir, ROUTER_MODEL_FILE), 'xx')
    expect(resolveRouterModel({ userDataDir: userData(), resourcesPath: resources(), env: {} }).source).toBe('missing')
    fs.rmSync(path.join(dir, ROUTER_BUNDLE_META))
    expect(resolveRouterModel({ userDataDir: userData(), resourcesPath: resources(), env: {} }).source).toBe('missing')
  })

  it('does not trust a bundle built from different bytes than the pinned ones', () => {
    const dir = putBundle()
    const meta = JSON.parse(fs.readFileSync(path.join(dir, ROUTER_BUNDLE_META), 'utf8'))
    meta.files[0].sha256 = 'b'.repeat(64)
    fs.writeFileSync(path.join(dir, ROUTER_BUNDLE_META), JSON.stringify(meta))
    expect(resolveRouterModel({ userDataDir: userData(), resourcesPath: resources(), env: {} }).source).toBe('missing')
  })

  it('does not look at resources in development (no resourcesPath)', () => {
    putBundle()
    expect(resolveRouterModel({ userDataDir: userData(), env: {} }).source).toBe('missing')
  })

  it('the override wins over the bundle, and a broken override falls through to it', () => {
    putBundle()
    const override = path.join(tmp, 'override')
    put(override, SMALL)
    const env = { ORBIT_ROUTER_MODEL_DIR: override }
    expect(resolveRouterModel({ userDataDir: userData(), resourcesPath: resources(), env })).toMatchObject({ source: 'override', dir: override })
    fs.rmSync(path.join(override, ROUTER_TOKENIZER_FILE))
    expect(resolveRouterModel({ userDataDir: userData(), resourcesPath: resources(), env }).source).toBe('bundled')
  })

  it('the bundle wins over the downloaded copy', () => {
    putBundle()
    put(downloadedRouterModelDir(userData()), Object.fromEntries(ROUTER_MANIFEST.files.map((f) => [f.path, 1])))
    expect(resolveRouterModel({ userDataDir: userData(), resourcesPath: resources(), env: {} }).source).toBe('bundled')
  })

  it('accepts a downloaded copy only at the pinned sizes', () => {
    const dir = downloadedRouterModelDir(userData())
    put(dir, Object.fromEntries(ROUTER_MANIFEST.files.map((f) => [f.path, 1])))
    expect(resolveRouterModel({ userDataDir: userData(), env: {} }).source).toBe('missing')
  })
})
