import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ToolContext } from './context'

/**
 * show_audio: keeps a project audio in the app collection or shows an audio that is
 * already there, returning the orbit-audio:// URL the chat-engine turns into a player.
 */

const userData = path.join(os.tmpdir(), `orbit-show-audio-${process.pid}`)

vi.mock('electron', () => ({
  app: { getPath: () => userData },
  BrowserWindow: { getAllWindows: () => [] },
  net: {},
  protocol: { handle: () => {}, registerSchemesAsPrivileged: () => {} },
  session: {},
  dialog: {},
}))

const { createShowAudioTool } = await import('./show-audio')
const { saveAudio } = await import('../audio-store')

type Exec = (input: unknown, options: unknown) => Promise<unknown>
const call = (tools: Record<string, unknown>, input: unknown) =>
  (tools.show_audio as { execute: Exec }).execute(input, { toolCallId: 'c1', messages: [], abortSignal: undefined })

const workdir = path.join(userData, 'work')
const WAV = Buffer.from('RIFF....WAVEfmt ')

const ctx = (): ToolContext => ({
  sessionId: 's1',
  directory: workdir,
  extraDirectories: [],
  abort: new AbortController().signal,
})

beforeAll(async () => {
  await fsp.mkdir(workdir, { recursive: true })
  await fsp.writeFile(path.join(workdir, 'toque.wav'), WAV)
  await fsp.writeFile(path.join(workdir, 'notas.txt'), 'hello')
})

afterAll(async () => {
  await fsp.rm(userData, { recursive: true, force: true })
})

describe('show_audio', () => {
  it('keeps a project audio in the app collection and returns the orbit-audio URL', async () => {
    const out = (await call(createShowAudioTool(ctx()), { path: 'toque.wav', title: 'Toque' })) as {
      audioUrl: string
      title: string
    }
    expect(out.audioUrl).toMatch(/^orbit-audio:\/\/aud_[a-z0-9]+\.wav$/)
    expect(out.title).toBe('Toque')
  })

  it('shows an audio already in the app from its ref or URL', async () => {
    const saved = await saveAudio(WAV, 'wav', { sessionId: 's1', name: 'Guardado', source: 'chat' })
    const tools = createShowAudioTool(null)
    const byUrl = (await call(tools, { audio: saved.url })) as { audioUrl: string; title: string }
    expect(byUrl.audioUrl).toBe(saved.url)
    expect(byUrl.title).toBe('Guardado')
    const byId = (await call(tools, { audio: saved.id })) as { audioUrl: string }
    expect(byId.audioUrl).toBe(saved.url)
  })

  it('rejects an unknown ref, a web address, a non-audio file and a missing file', async () => {
    const noFolder = createShowAudioTool(null)
    expect(typeof (await call(noFolder, { audio: 'https://example.com/a.mp3' }))).toBe('string')
    expect(typeof (await call(noFolder, { audio: 'aud_inexistente.wav' }))).toBe('string')
    expect(typeof (await call(noFolder, { path: 'toque.wav' }))).toBe('string')
    const tools = createShowAudioTool(ctx())
    expect(await call(tools, { path: 'notas.txt' })).toMatch(/Unsupported audio format/)
    expect(await call(tools, { path: 'nao-existe.wav' })).toMatch(/not found/)
  })
})
