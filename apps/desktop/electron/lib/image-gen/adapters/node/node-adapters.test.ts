import { createHash } from 'node:crypto'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { generatorSpec, pinnedUrl } from '../../contract/fixtures'
import { makePng } from '../fake/fakes'
import { LayeredCatalog } from './custom-catalog'
import { NodeImageLibrary } from './library'
import { NodeModelStore } from './model-store'

let dir: string
beforeEach(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'orbit-imagegen-test-'))
})
afterEach(async () => {
  await fsp.rm(dir, { recursive: true, force: true })
})

/** A fetch that serves `body`, honours Range, and can die in the middle. */
function fakeFetch(body: Buffer, options: { dieAfter?: number; ignoreRange?: boolean } = {}) {
  const requests: Array<{ range?: string }> = []
  const impl = (async (_url: string, init?: RequestInit) => {
    const range = (init?.headers as Record<string, string> | undefined)?.Range
    requests.push({ range })
    const start = range && !options.ignoreRange ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0
    const slice = body.subarray(start)
    const limit = options.dieAfter ?? slice.length
    let sent = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= limit) {
          if (options.dieAfter !== undefined && limit < slice.length) controller.error(new Error('connection reset'))
          else controller.close()
          return
        }
        const end = Math.min(sent + 4, limit)
        controller.enqueue(new Uint8Array(slice.subarray(sent, end)))
        sent = end
      },
    })
    return new Response(stream, { status: range && !options.ignoreRange ? 206 : 200 })
  }) as unknown as typeof fetch
  return { impl, requests }
}

function specFor(body: Buffer, overrides: { sha256?: string } = {}) {
  return generatorSpec({
    id: 'dl-model',
    files: [
      {
        role: 'checkpoint',
        name: 'model.gguf',
        url: pinnedUrl('model.gguf'),
        bytes: body.length,
        sha256: overrides.sha256 ?? createHash('sha256').update(body).digest('hex'),
      },
    ],
  })
}

describe('NodeModelStore', () => {
  const body = Buffer.from('0123456789abcdefghij')

  it('downloads, verifies and installs a model, reporting progress up to the total', async () => {
    const store = new NodeModelStore({ root: dir, fetchImpl: fakeFetch(body).impl })
    const spec = specFor(body)
    expect((await store.state(spec)).state).toBe('not-installed')
    const seen: number[] = []
    await store.download(spec, (bytes) => seen.push(bytes), new AbortController().signal)
    expect(seen.at(-1)).toBe(body.length)
    expect((await store.state(spec)).state).toBe('installed')
    const paths = await store.paths(spec)
    expect(await fsp.readFile(paths.checkpoint!)).toEqual(body)
  })

  it('keeps the partial file when the connection drops and resumes it with a Range request', async () => {
    const spec = specFor(body)
    const broken = fakeFetch(body, { dieAfter: 8 })
    const first = new NodeModelStore({ root: dir, fetchImpl: broken.impl })
    await expect(first.download(spec, () => {}, new AbortController().signal)).rejects.toMatchObject({ code: 'download-failed' })
    expect((await first.state(spec))).toEqual({ state: 'not-installed', receivedBytes: 8 })

    const healthy = fakeFetch(body)
    const second = new NodeModelStore({ root: dir, fetchImpl: healthy.impl })
    await second.download(spec, () => {}, new AbortController().signal)
    expect(healthy.requests[0].range).toBe('bytes=8-')
    expect((await second.state(spec)).state).toBe('installed')
  })

  it('starts over when the origin ignores the Range request', async () => {
    const spec = specFor(body)
    await fsp.mkdir(path.join(dir, spec.id), { recursive: true })
    await fsp.writeFile(path.join(dir, spec.id, 'model.gguf.part'), body.subarray(0, 6))
    const store = new NodeModelStore({ root: dir, fetchImpl: fakeFetch(body, { ignoreRange: true }).impl })
    await store.download(spec, () => {}, new AbortController().signal)
    expect((await store.state(spec)).state).toBe('installed')
  })

  it('refuses and deletes a file whose sha256 does not match', async () => {
    const spec = specFor(body, { sha256: 'ff'.repeat(32) })
    const store = new NodeModelStore({ root: dir, fetchImpl: fakeFetch(body).impl })
    await expect(store.download(spec, () => {}, new AbortController().signal)).rejects.toMatchObject({ code: 'download-failed', message: expect.stringContaining('sha256') })
    expect(await store.state(spec)).toEqual({ state: 'not-installed', receivedBytes: 0 })
  })

  it('refuses a download that ends short of the declared size', async () => {
    const spec = generatorSpec({ id: 'short', files: [{ role: 'checkpoint', name: 'm.gguf', url: pinnedUrl('m.gguf'), bytes: body.length + 10, sha256: 'ab'.repeat(32) }] })
    const store = new NodeModelStore({ root: dir, fetchImpl: fakeFetch(body).impl })
    await expect(store.download(spec, () => {}, new AbortController().signal)).rejects.toMatchObject({ message: expect.stringContaining('incomplete') })
  })

  it('rejects with `cancelled` when aborted, keeping what arrived', async () => {
    const spec = specFor(body)
    const controller = new AbortController()
    const store = new NodeModelStore({ root: dir, fetchImpl: fakeFetch(body).impl })
    await expect(store.download(spec, (bytes) => bytes >= 8 && controller.abort(), controller.signal)).rejects.toMatchObject({ code: 'cancelled' })
    expect((await store.state(spec)).state).toBe('not-installed')
  })

  it('uses a localPath file in place, never deletes it, and reports a missing one', async () => {
    const mine = path.join(dir, 'mine.gguf')
    const spec = generatorSpec({ id: 'local', files: [{ role: 'checkpoint', name: 'mine.gguf', localPath: mine, bytes: 0 }] })
    const store = new NodeModelStore({ root: path.join(dir, 'models') })
    expect((await store.state(spec)).state).toBe('not-installed')
    await expect(store.paths(spec)).rejects.toMatchObject({ code: 'model-not-installed' })
    await fsp.writeFile(mine, 'weights')
    expect((await store.state(spec)).state).toBe('installed')
    expect((await store.paths(spec)).checkpoint).toBe(mine)
    await store.remove(spec)
    expect(await fsp.readFile(mine, 'utf8')).toBe('weights')
  })

  it('removes the folder of a downloaded model', async () => {
    const spec = specFor(body)
    const store = new NodeModelStore({ root: dir, fetchImpl: fakeFetch(body).impl })
    await store.download(spec, () => {}, new AbortController().signal)
    await store.remove(spec)
    expect((await store.state(spec)).state).toBe('not-installed')
  })
})

describe('NodeImageLibrary', () => {
  const record = (id: string) => ({
    id,
    createdAt: 1,
    origin: 'generated' as const,
    prompt: 'p',
    modelId: 'm',
    width: 8,
    height: 8,
    durationMs: 1,
    file: `${id}.png`,
  })

  it('stores, lists, reads, favourites and removes images, and survives a restart', async () => {
    const library = new NodeImageLibrary(dir)
    await library.add(record('a'), makePng(8, 8))
    await library.add(record('b'), makePng(16, 16))
    expect((await library.list()).map((r) => r.id)).toEqual(['a', 'b'])
    expect((await library.update('a', { favorite: true }))?.favorite).toBe(true)
    expect(await library.update('nope', { favorite: true })).toBeUndefined()

    const reopened = new NodeImageLibrary(dir)
    expect((await reopened.get('a'))?.favorite).toBe(true)
    expect((await reopened.read('b')).length).toBeGreaterThan(8)

    await reopened.remove('a')
    expect((await reopened.list()).map((r) => r.id)).toEqual(['b'])
    await expect(reopened.read('a')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('keeps every record when many images are added at the same time', async () => {
    const library = new NodeImageLibrary(dir)
    await Promise.all(Array.from({ length: 20 }, (_, i) => library.add(record(`img${i}`), makePng(8, 8))))
    expect(await library.list()).toHaveLength(20)
  })

  it('refuses an id that could escape the folder', async () => {
    const library = new NodeImageLibrary(dir)
    await expect(library.read('../secret')).rejects.toMatchObject({ code: 'invalid-request' })
  })

  it('starts empty when the index is missing or damaged', async () => {
    await fsp.writeFile(path.join(dir, 'index.json'), '{not json')
    expect(await new NodeImageLibrary(dir).list()).toEqual([])
  })
})

describe('LayeredCatalog', () => {
  const builtin = [generatorSpec({ id: 'built-in' })]

  it('serves only the built-ins when there is no custom file', async () => {
    const catalog = new LayeredCatalog(builtin, path.join(dir, 'custom-models.json'))
    expect((await catalog.list()).map((m) => m.id)).toEqual(['built-in'])
    expect(await catalog.problems()).toEqual([])
  })

  it('adds valid custom models (marked custom) and reports the invalid ones without hiding the rest', async () => {
    const file = path.join(dir, 'custom-models.json')
    const good = generatorSpec({ id: 'my-model', files: [{ role: 'checkpoint', name: 'mine.gguf', localPath: '/Users/me/mine.gguf', bytes: 0 }] })
    const bad = generatorSpec({ id: 'Bad Id' })
    const clash = generatorSpec({ id: 'built-in' })
    await fsp.writeFile(file, JSON.stringify([good, bad, clash]))
    const catalog = new LayeredCatalog(builtin, file)

    expect((await catalog.list()).map((m) => m.id)).toEqual(['built-in', 'my-model'])
    expect((await catalog.get('my-model'))?.origin).toBe('custom')
    const problems = (await catalog.problems()).join('\n')
    expect(problems).toMatch(/id must match/)
    expect(problems).toMatch(/already used/)
  })

  it('reports a file that is not JSON, and picks up edits after refresh()', async () => {
    const file = path.join(dir, 'custom-models.json')
    await fsp.writeFile(file, '[oops')
    const catalog = new LayeredCatalog(builtin, file)
    expect((await catalog.problems()).length).toBe(1)
    expect((await catalog.list()).map((m) => m.id)).toEqual(['built-in'])

    await fsp.writeFile(file, JSON.stringify([generatorSpec({ id: 'later', files: [{ role: 'checkpoint', name: 'x.gguf', localPath: '/x.gguf', bytes: 0 }] })]))
    catalog.refresh()
    expect((await catalog.list()).map((m) => m.id)).toEqual(['built-in', 'later'])
  })
})
