import fsp from 'node:fs/promises'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls: [string, ...unknown[]][] = []
let known = true
let renderFails = false
let finishRender: (() => void) | null = null

vi.mock('../video/motion-store', () => ({
  getMotion: async () => (known ? { folder: '/x' } : undefined),
  ensureMotionWatched: async (id: string) => void calls.push(['watch', id]),
  renderRegisteredMotion: async (id: string, req: unknown, onProgress?: (f: number, t: number) => void) => {
    calls.push(['render', id, req])
    onProgress?.(3, 10)
    // The render goes on after the request is answered: the test decides when it ends.
    await new Promise<void>((resolve) => (finishRender = resolve))
    if (renderFails) throw new Error('ffmpeg exploded')
    return { id, path: process.execPath, width: 1920, height: 1080, fps: 30, duration: 2, frames: 60 }
  },
}))
vi.mock('../video/motion-layers-result', () => ({ motionLayersResult: async (id: string) => ({ layers: [], id }) }))
vi.mock('../video/motion-project', () => ({
  exportMotionProject: async () => ({ buffer: Buffer.from('zip'), name: 'piece.zip', files: 4 }),
}))
vi.mock('../companion-server', () => ({
  forwardMotionProgress: (p: unknown) => void calls.push(['progress', p]),
  forwardMotionRenderDone: (d: unknown) => void calls.push(['done', d]),
}))

const { handleMotionRequest, cleanRenderOptions } = await import('./motion-requests')

beforeEach(() => {
  calls.length = 0
  known = true
  renderFails = false
  finishRender = null
})

describe('what a peer may ask of a composition', () => {
  it('measures the layers of a piece this machine registered, watching it first', async () => {
    const out = await handleMotionRequest({ type: 'piece:layers', id: 'mv_a1' })
    expect(out).toEqual({ layers: [], id: 'mv_a1' })
    expect(calls[0]).toEqual(['watch', 'mv_a1'])
  })

  it('knows no piece that is not in its registry, and needs an id', async () => {
    known = false
    await expect(handleMotionRequest({ type: 'piece:layers', id: 'mv_zz' })).rejects.toThrow('not_found')
    known = true
    await expect(handleMotionRequest({ type: 'piece:layers' })).rejects.toThrow('invalid')
    await expect(handleMotionRequest({ type: 'piece:nope', id: 'mv_a1' })).rejects.toThrow('invalid')
  })

  it('starts a render and answers at once; the result comes later as an event with transfer tokens, never a path', async () => {
    const answer = await handleMotionRequest({
      type: 'piece:render',
      id: 'mv_a1',
      options: { format: 'mp4', saveAs: '/etc/evil', output: '../../outside.mp4', fps: 24 },
    })
    expect(answer).toEqual({ started: true })
    expect(calls.some((c) => c[0] === 'done')).toBe(false)
    await vi.waitFor(() => expect(finishRender).not.toBeNull())
    expect(calls.find((c) => c[0] === 'render')![2]).toEqual({ format: 'mp4', fps: 24 })
    expect(calls.find((c) => c[0] === 'progress')![1]).toEqual({ id: 'mv_a1', frame: 3, total: 10 })

    finishRender!()
    await vi.waitFor(() => expect(calls.some((c) => c[0] === 'done')).toBe(true))
    const done = calls.find((c) => c[0] === 'done')![1] as { ok: boolean; response: { video: { token: string }; width: number } }
    expect(done.ok).toBe(true)
    expect(done.response.video.token).toMatch(/^xfr_/)
    expect(done.response.width).toBe(1920)
    expect(JSON.stringify(done)).not.toContain(process.execPath)
  })

  it('reports a failed render as an event, and frees the piece for another try', async () => {
    renderFails = true
    await handleMotionRequest({ type: 'piece:render', id: 'mv_a1' })
    await vi.waitFor(() => expect(finishRender).not.toBeNull())
    finishRender!()
    await vi.waitFor(() => expect(calls.some((c) => c[0] === 'done')).toBe(true))
    expect(calls.find((c) => c[0] === 'done')![1]).toEqual({ id: 'mv_a1', ok: false, error: 'ffmpeg exploded' })
    // Not stuck as "rendering": a new one is accepted.
    finishRender = null
    await expect(handleMotionRequest({ type: 'piece:render', id: 'mv_a1' })).resolves.toEqual({ started: true })
    await vi.waitFor(() => expect(finishRender).not.toBeNull())
    finishRender!()
  })

  it('refuses a second render of the same piece while one is running', async () => {
    await handleMotionRequest({ type: 'piece:render', id: 'mv_a1' })
    await expect(handleMotionRequest({ type: 'piece:render', id: 'mv_a1' })).rejects.toThrow('already_rendering')
    await vi.waitFor(() => expect(finishRender).not.toBeNull())
    finishRender!()
    await vi.waitFor(() => expect(calls.some((c) => c[0] === 'done')).toBe(true))
  })

  it('builds the project zip and hands it over as a temporary transfer', async () => {
    const out = (await handleMotionRequest({ type: 'piece:export', id: 'mv_a1' })) as { files: number; zip: { token: string; name: string } }
    expect(out.files).toBe(4)
    expect(out.zip.name).toBe('piece.zip')
    expect(out.zip.token).toMatch(/^xfr_/)
    // The temporary folder holds the zip until the transfer expires.
    await fsp.rm((await import('./transfers')).transferFile(out.zip.token)!, { force: true })
  })
})

describe('the render options a peer may set', () => {
  it('keeps only the modal knobs, typed, and no destination', () => {
    expect(
      cleanRenderOptions({
        format: 'webm-alpha',
        transparent: true,
        quality: 'small',
        width: 1280,
        height: Number.NaN,
        fps: '30',
        separateAudio: true,
        props: { title: 'Hi' },
        saveAs: '/tmp/x',
        output: 'y.mp4',
      }),
    ).toEqual({ format: 'webm-alpha', transparent: true, quality: 'small', width: 1280, separateAudio: true, props: { title: 'Hi' } })
  })

  it('drops an unknown quality and a props list', () => {
    expect(cleanRenderOptions({ quality: 'ultra', props: ['a'] })).toEqual({})
    expect(cleanRenderOptions(null)).toEqual({})
  })
})
