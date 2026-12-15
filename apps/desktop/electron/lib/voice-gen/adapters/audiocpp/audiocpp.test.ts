import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BUILTIN_SPEECH_MODELS } from '../../catalog/builtin-models'
import { describeSpeechEngineContract } from '../../contract/speech-engine.contract'
import { resolveSynthesis } from '../../domain/synthesis'
import { encodeWav, parseWav, tone } from '../../domain/wav'
import { audioBinaryCandidates } from './binary'
import { serverConfig, speechRequest } from './config'
import { AudioCppEngine, type AudioCppEngineOptions } from './engine'
import { fakeAudioLauncher, type FakeAudioServerOptions } from './fake-audiocpp-server'

const [audio8, omni] = BUILTIN_SPEECH_MODELS
let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audiocpp-'))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

function newEngine(server: FakeAudioServerOptions = {}, options: Partial<AudioCppEngineOptions> = {}) {
  const { launcher, log } = fakeAudioLauncher(server)
  const engine = new AudioCppEngine({ resolveBinary: () => '/bin/audiocpp_server', runtimeDir: dir, launch: launcher, pollMs: 5, backend: 'cpu', ...options })
  return { engine, log }
}

function referenceFile(seconds: number): string {
  const file = path.join(dir, `ref-${seconds}.wav`)
  fs.writeFileSync(file, encodeWav(tone(seconds * 1000, 24000), 24000))
  return file
}

const run = (engine: AudioCppEngine, text: string, extra: Partial<Parameters<AudioCppEngine['synthesize']>[0]> = {}) =>
  engine.synthesize({
    model: audio8,
    paths: { model: '/models/a.gguf' },
    synthesis: resolveSynthesis(audio8, { text, seed: 10 }),
    signal: new AbortController().signal,
    onProgress: () => undefined,
    ...extra,
  })

describeSpeechEngineContract('audiocpp over a fake server', () => {
  const { engine } = newEngine({ delayMs: 30 })
  return { adapter: engine, model: audio8, paths: { model: '/models/a.gguf' }, reference: { path: referenceFile(5), transcript: 'transcript' } }
})

describe('audio.cpp configuration', () => {
  it('exposes tts and clon tasks for Audio8, lazily loaded, on the requested port', () => {
    const config = serverConfig(audio8, '/m/a.gguf', 4321, 'metal', 8)
    expect(config).toMatchObject({ host: '127.0.0.1', port: 4321, backend: 'metal', lazy_load: true })
    expect(config.models.map((m) => [m.id, m.task, m.family])).toEqual([
      ['tts', 'tts', 'audio8_tts'],
      ['clon', 'clon', 'audio8_tts'],
    ])
  })

  it('exposes a single tts task for OmniVoice, which clones through it', () => {
    expect(serverConfig(omni, '/m/o.gguf', 1, 'cpu', 2).models.map((m) => [m.id, m.task])).toEqual([['tts', 'tts']])
  })

  it('builds an Audio8 request with sampling options and the clone model for a reference', () => {
    const synthesis = resolveSynthesis(audio8, { text: 'Hi', seed: 4, temperature: 0.5 })
    expect(speechRequest(audio8, synthesis)).toEqual({
      model: 'tts',
      input: 'Hi',
      options: { seed: 4, temperature: 0.5, top_p: 0.8, top_k: 30, max_tokens: 1024 },
    })
    expect(speechRequest(audio8, synthesis, { path: '/r.wav', transcript: 'said' })).toMatchObject({ model: 'clon', voice_ref: '/r.wav', reference_text: 'said' })
  })

  it('builds an OmniVoice request with language and voice design, and no sampling knobs', () => {
    const synthesis = resolveSynthesis(omni, { text: 'Hi [laughter]', seed: 1, language: 'pt', instruct: 'female, low pitch' })
    expect(speechRequest(omni, synthesis)).toEqual({
      model: 'tts',
      input: 'Hi [laughter]',
      options: { seed: 1, language: 'pt', instruct: 'female, low pitch' },
    })
    expect(speechRequest(omni, resolveSynthesis(omni, { text: 'x', seed: 1 }), { path: '/r.wav', transcript: '' })).toMatchObject({ model: 'tts', voice_ref: '/r.wav' })
  })

  it('resolves the binary from the env, the resources, the dev build and userData, in that order', () => {
    expect(audioBinaryCandidates({ envDir: '/e', resourcesPath: '/r', appPath: '/a', dataDir: '/d', platform: 'darwin', arch: 'arm64' })).toEqual([
      '/e/audiocpp_server',
      '/r/audio-engine/audiocpp_server',
      '/a/resources/audio-engine/darwin-arm64/audiocpp_server',
      '/d/bin/audiocpp_server',
    ])
  })
})

describe('AudioCppEngine', () => {
  it('starts one server, writes its config, and reuses it for the next request', async () => {
    const { engine, log } = newEngine()
    const first = await run(engine, 'first')
    await run(engine, 'second')
    expect(parseWav(first.wav)?.durationMs).toBeGreaterThan(0)
    expect(log.launches).toHaveLength(1)
    expect(log.launches[0].slice(0, 1)).toEqual(['--config'])
    expect(log.launches[0]).toContain('--no-ui')
    const config = JSON.parse(fs.readFileSync(path.join(dir, `server-${audio8.id}.json`), 'utf8'))
    expect(config.models[0].path).toBe('/models/a.gguf')
    expect(log.bodies).toHaveLength(2)
    expect(engine.status()).toEqual({ running: true, modelId: audio8.id })
    await engine.release()
  })

  it('reports the loading stage only when it has to start the server', async () => {
    const { engine } = newEngine()
    const stages: string[] = []
    await run(engine, 'a', { onProgress: (p) => stages.push(p.stage) })
    await run(engine, 'b', { onProgress: (p) => stages.push(p.stage) })
    expect(stages).toEqual(['loading', 'synthesizing', 'synthesizing'])
    await engine.release()
  })

  it('restarts the server when another model is asked for', async () => {
    const { engine, log } = newEngine()
    await run(engine, 'a')
    await run(engine, 'b', { model: omni, paths: { model: '/models/o.gguf' }, synthesis: resolveSynthesis(omni, { text: 'b' }) })
    expect(log.launches).toHaveLength(2)
    expect(log.kills).toBe(1)
    await engine.release()
  })

  it('is unavailable without the binary, with the way to fix it', async () => {
    const { engine } = newEngine({}, { resolveBinary: () => null })
    await expect(run(engine, 'a')).rejects.toMatchObject({ code: 'engine-unavailable', message: expect.stringMatching(/ORBIT_AUDIO_BIN_DIR/) })
  })

  it('stops the server after the idle period and starts it again on demand', async () => {
    const { engine, log } = newEngine({}, { idleMs: 60 })
    await run(engine, 'a')
    expect(engine.status().running).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(engine.status().running).toBe(false)
    await run(engine, 'b')
    expect(log.launches).toHaveLength(2)
    await engine.release()
  })

  it('kills the server when a request is cancelled in the middle (there is no cancel API)', async () => {
    const { engine, log } = newEngine({ delayMs: 500 })
    const controller = new AbortController()
    const pending = run(engine, 'long', { signal: controller.signal, onProgress: (p) => p.stage === 'synthesizing' && setTimeout(() => controller.abort(), 10) })
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' })
    expect(log.kills).toBe(1)
    expect(engine.status().running).toBe(false)
  })

  it('retries with another seed when the piece never closes its sentence', async () => {
    const { engine, log } = newEngine({ failFirst: { count: 2, message: 'generation hit max_tokens before EOS' } })
    const audio = await run(engine, 'hello')
    expect(parseWav(audio.wav)).not.toBeNull()
    expect(log.bodies.map((b) => (b.options as { seed: number }).seed)).toEqual([10, 11, 12])
    await engine.release()
  })

  it('gives up after the retries', async () => {
    const { engine } = newEngine({ failFirst: { count: 9, message: 'hit max_tokens' } }, { maxRetries: 1 })
    await expect(run(engine, 'hello')).rejects.toMatchObject({ code: 'engine-failed', message: expect.stringMatching(/500/) })
    await engine.release()
  })

  it('restarts once after the GPU runs out of memory, then explains the failure', async () => {
    const recovers = newEngine({ failFirst: { count: 1, message: 'Insufficient Memory' } })
    await expect(run(recovers.engine, 'hello')).resolves.toBeTruthy()
    expect(recovers.log.launches).toHaveLength(2)
    await recovers.engine.release()

    const hopeless = newEngine({ failFirst: { count: 9, message: 'graph compute failed' } })
    await expect(run(hopeless.engine, 'hello')).rejects.toMatchObject({ code: 'engine-failed', message: expect.stringMatching(/GPU ran out of memory/) })
    await hopeless.engine.release()
  })

  it('refuses a reference longer than the model takes before spending a restart on it', async () => {
    const { engine, log } = newEngine()
    await expect(run(engine, 'hi', { reference: { path: referenceFile(20), transcript: 't' } })).rejects.toMatchObject({ code: 'reference-invalid' })
    await expect(run(engine, 'hi', { reference: { path: path.join(dir, 'missing.wav'), transcript: 't' } })).rejects.toMatchObject({ code: 'reference-invalid' })
    expect(log.launches).toHaveLength(0)
  })

  it('sends the reference and its transcript to the clone model', async () => {
    const { engine, log } = newEngine()
    const reference = { path: referenceFile(5), transcript: 'the exact words' }
    await run(engine, 'in her voice', { reference })
    expect(log.bodies[0]).toMatchObject({ model: 'clon', voice_ref: reference.path, reference_text: 'the exact words' })
    await engine.release()
  })
})
