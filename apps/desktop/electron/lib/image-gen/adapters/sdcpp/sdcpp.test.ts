import fsp from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { describeGeneratorContract, describeUpscalerContract, sourcePng } from '../../contract/engine.contract'
import { generatorSpec, upscalerSpec } from '../../contract/fixtures'
import { resolveGeneration } from '../../domain/generation'
import { BUILTIN_MODELS } from '../../catalog/builtin-models'
import { makePng } from '../fake/fakes'
import { pngSize } from '../../domain/generation'
import { firstImage, imgGenBody, mapProgress, serverArgs, upscaleArgs } from './args'
import { binaryCandidates, resolveSdBinary } from './binary'
import { fakeSdLauncher } from './fake-sd-server'
import { SdCppGenerator } from './generator'
import { SdServerManager } from './server-manager'
import { SdCppUpscaler, type CommandRunner } from './upscaler'

const sdModel = generatorSpec({ id: 'sd-gen', engine: 'sdcpp' })
const sdPaths = { checkpoint: '/models/sd-gen/model.gguf' }

function newGenerator(options: Parameters<typeof fakeSdLauncher>[0] = {}, idleMs?: number) {
  const { launcher, log } = fakeSdLauncher(options)
  const servers = new SdServerManager({ resolveBinary: () => '/bin/sd-server', launch: launcher, pollMs: 5, idleMs })
  return { generator: new SdCppGenerator({ servers, pollMs: 2 }), servers, log }
}

describeGeneratorContract('sdcpp over a fake sd-server', () => {
  const { generator, servers } = newGenerator()
  return { adapter: generator, model: sdModel, paths: sdPaths, dispose: () => servers.stop() }
})

/** Runs the "binary" in memory: reads the `-i` file, writes a `scale`x bigger PNG at `-o`. */
function fakeRunner(scale: number, behaviour: { code?: number; skipOutput?: boolean } = {}): CommandRunner & { calls: string[][] } {
  const calls: string[][] = []
  const run: CommandRunner = async (_binary, args) => {
    calls.push(args)
    if (behaviour.code && behaviour.code !== 0) return { code: behaviour.code, output: 'ggml_backend: out of memory' }
    if (!behaviour.skipOutput) {
      const input = new Uint8Array(await fsp.readFile(args[args.indexOf('-i') + 1]))
      const { width, height } = pngSize(input)
      await fsp.writeFile(args[args.indexOf('-o') + 1], makePng(width * scale, height * scale))
    }
    return { code: 0, output: '' }
  }
  return Object.assign(run, { calls })
}

describeUpscalerContract('sdcpp with a fake sd-cli', () => ({
  adapter: new SdCppUpscaler({ resolveBinary: () => '/bin/sd-cli', run: fakeRunner(4) }),
  model: upscalerSpec({ engine: 'sdcpp' }),
  paths: { upscale: '/models/test-up/up.pth' },
  source: sourcePng(16, 8),
}))

describe('sdcpp generator', () => {
  it('maps the resolved generation to the native request body', async () => {
    const { generator, servers, log } = newGenerator()
    const generation = resolveGeneration(sdModel, { modelId: sdModel.id, prompt: 'a cat', width: 256, height: 192, steps: 2, seed: 9 })
    await generator.generate({ model: sdModel, paths: sdPaths, generation, signal: new AbortController().signal, onProgress: () => {} })
    await servers.stop()
    expect(log.bodies[0]).toMatchObject({
      prompt: 'a cat',
      width: 256,
      height: 192,
      seed: 9,
      sample_params: { sample_method: 'euler_a', sample_steps: 2, guidance: { txt_cfg: 1 } },
    })
  })

  it('keeps the server warm for the same model and restarts it for another', async () => {
    const { generator, servers, log } = newGenerator()
    const run = (model = sdModel, paths = sdPaths) =>
      generator.generate({
        model,
        paths,
        generation: resolveGeneration(model, { modelId: model.id, prompt: 'x', steps: 1 }),
        signal: new AbortController().signal,
        onProgress: () => {},
      })
    await run()
    await run()
    expect(log.launches).toHaveLength(1)
    const other = generatorSpec({ id: 'other', engine: 'sdcpp' })
    await run(other, { checkpoint: '/models/other/model.gguf' })
    expect(log.launches).toHaveLength(2)
    expect(log.kills).toBe(1) // the first server went away to free its memory
    await servers.stop()
    expect(log.kills).toBe(2)
  })

  it('cancels the job on the server when aborted', async () => {
    const { generator, servers, log } = newGenerator()
    const controller = new AbortController()
    const running = generator.generate({
      model: sdModel,
      paths: sdPaths,
      generation: resolveGeneration(sdModel, { modelId: sdModel.id, prompt: 'x', steps: 100 }),
      signal: controller.signal,
      onProgress: (p) => p.stage === 'sampling' && controller.abort(),
    })
    await expect(running).rejects.toMatchObject({ code: 'cancelled' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(log.cancels).toHaveLength(1)
    await servers.stop()
  })

  it('surfaces the message of a failed job', async () => {
    const { generator, servers } = newGenerator({ failJobWith: 'not enough memory' })
    await expect(
      generator.generate({
        model: sdModel,
        paths: sdPaths,
        generation: resolveGeneration(sdModel, { modelId: sdModel.id, prompt: 'x', steps: 1 }),
        signal: new AbortController().signal,
        onProgress: () => {},
      }),
    ).rejects.toMatchObject({ code: 'engine-failed', message: 'not enough memory' })
    await servers.stop()
  })

  it('reports the engine as unavailable when there is no binary', async () => {
    const servers = new SdServerManager({ resolveBinary: () => null })
    const generator = new SdCppGenerator({ servers })
    await expect(
      generator.generate({
        model: sdModel,
        paths: sdPaths,
        generation: resolveGeneration(sdModel, { modelId: sdModel.id, prompt: 'x' }),
        signal: new AbortController().signal,
        onProgress: () => {},
      }),
    ).rejects.toMatchObject({ code: 'engine-unavailable' })
  })

  it('reports a server that dies while loading the model, with what it printed', async () => {
    const { generator } = newGenerator({ exitAtStart: true })
    await expect(
      generator.generate({
        model: sdModel,
        paths: sdPaths,
        generation: resolveGeneration(sdModel, { modelId: sdModel.id, prompt: 'x' }),
        signal: new AbortController().signal,
        onProgress: () => {},
      }),
    ).rejects.toMatchObject({ code: 'engine-failed', message: expect.stringContaining('failed to load the model') })
  })

  it('stops the server after the idle period', async () => {
    const { generator, servers, log } = newGenerator({}, 250)
    await generator.generate({
      model: sdModel,
      paths: sdPaths,
      generation: resolveGeneration(sdModel, { modelId: sdModel.id, prompt: 'x', steps: 1 }),
      signal: new AbortController().signal,
      onProgress: () => {},
    })
    expect(servers.isRunning).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(servers.isRunning).toBe(false)
    expect(log.kills).toBe(1)
  })
})

describe('sdcpp upscaler', () => {
  it('passes the weights and the files to sd-cli', async () => {
    const runner = fakeRunner(4)
    const upscaler = new SdCppUpscaler({ resolveBinary: () => '/bin/sd-cli', run: runner })
    await upscaler.upscale({
      model: upscalerSpec({ engine: 'sdcpp' }),
      paths: { upscale: '/models/up.pth' },
      png: makePng(8, 8),
      signal: new AbortController().signal,
      onProgress: () => {},
    })
    expect(runner.calls[0].slice(0, 4)).toEqual(['-M', 'upscale', '--upscale-model', '/models/up.pth'])
  })

  it('reports a failed run with the end of its output, and a run that wrote nothing', async () => {
    const run = (r: CommandRunner) =>
      new SdCppUpscaler({ resolveBinary: () => '/bin/sd-cli', run: r }).upscale({
        model: upscalerSpec({ engine: 'sdcpp' }),
        paths: { upscale: '/models/up.pth' },
        png: makePng(8, 8),
        signal: new AbortController().signal,
        onProgress: () => {},
      })
    await expect(run(fakeRunner(4, { code: 1 }))).rejects.toMatchObject({ code: 'engine-failed', message: expect.stringContaining('out of memory') })
    await expect(run(fakeRunner(4, { skipOutput: true }))).rejects.toMatchObject({ code: 'engine-failed' })
  })

  it('reports the engine as unavailable without the binary', async () => {
    const upscaler = new SdCppUpscaler({ resolveBinary: () => null })
    await expect(
      upscaler.upscale({ model: upscalerSpec(), paths: { upscale: '/x' }, png: makePng(8, 8), signal: new AbortController().signal, onProgress: () => {} }),
    ).rejects.toMatchObject({ code: 'engine-unavailable' })
  })
})

describe('sdcpp arguments', () => {
  it('maps every file role of the built-in models to the flag the runtime expects', () => {
    const klein = BUILTIN_MODELS.find((m) => m.id === 'flux2-klein-4b-q4')!
    const paths = { diffusion: '/d.gguf', llm: '/l.gguf', vae: '/v.safetensors' }
    expect(serverArgs(klein, paths, 4321)).toEqual([
      '--diffusion-model', '/d.gguf', '--llm', '/l.gguf', '--vae', '/v.safetensors',
      '--listen-ip', '127.0.0.1', '--listen-port', '4321',
      '--params-backend', 'te=disk', // the encoder is read from disk on demand (Klein's own engineArgs)
    ])
    const single = generatorSpec()
    expect(serverArgs(single, { checkpoint: '/c.safetensors' }, 1)).toEqual(['-m', '/c.safetensors', '--listen-ip', '127.0.0.1', '--listen-port', '1'])
  })

  it('appends the model engineArgs and refuses a model with a missing file', () => {
    const model = generatorSpec({ engineArgs: ['--diffusion-fa'] })
    expect(serverArgs(model, { checkpoint: '/c' }, 1).slice(-1)).toEqual(['--diffusion-fa'])
    expect(() => serverArgs(model, {}, 1)).toThrow(/missing/)
  })

  it('builds the upscale command', () => {
    const model = upscalerSpec()
    expect(upscaleArgs(model, { upscale: '/w.pth' }, '/in.png', '/out.png')).toEqual(['-M', 'upscale', '--upscale-model', '/w.pth', '-i', '/in.png', '-o', '/out.png'])
    expect(() => upscaleArgs(model, {}, 'a', 'b')).toThrow(/missing/)
  })

  it('adds the pictures of an edit to the body, and nothing for a plain generation', () => {
    const generation = { prompt: 'p', negativePrompt: '', width: 64, height: 32, steps: 3, guidance: 2, sampler: 'euler', seed: 5 }
    const png = new Uint8Array([1, 2, 3])
    const b64 = Buffer.from(png).toString('base64')
    expect(imgGenBody(generation)).not.toHaveProperty('ref_images')
    expect(imgGenBody(generation, { references: [png, png] })).toMatchObject({ ref_images: [b64, b64] })
    expect(imgGenBody(generation, { references: [png, png] })).not.toHaveProperty('init_image')
    expect(imgGenBody(generation, { init: png, mask: png, references: [], strength: 0.4 })).toMatchObject({
      init_image: b64,
      mask_image: b64,
      strength: 0.4,
    })
  })

  it('builds the body, maps stages (unknown ones are "loading") and reads the image', () => {
    const body = imgGenBody({ prompt: 'p', negativePrompt: 'n', width: 64, height: 32, steps: 3, guidance: 2, sampler: 'euler', seed: 5 })
    expect(body).toMatchObject({ prompt: 'p', negative_prompt: 'n', seed: 5, sample_params: { sample_steps: 3, guidance: { txt_cfg: 2 } } })
    expect(mapProgress({ status: 'generating', progress: { stage: 'sampling', completed: 2, total: 4 } })).toEqual({ stage: 'sampling', completed: 2, total: 4 })
    expect(mapProgress({ status: 'generating', progress: { stage: 'vae_decode' } })).toEqual({ stage: 'decoding' })
    expect(mapProgress({ status: 'generating', progress: { stage: 'something_new' } })).toEqual({ stage: 'loading' })
    expect(Array.from(firstImage({ status: 'completed', result: { images: [{ b64_json: Buffer.from([1, 2, 3]).toString('base64') }] } }))).toEqual([1, 2, 3])
    expect(() => firstImage({ status: 'completed', result: { images: [] } })).toThrow(/without returning/)
  })
})

describe('sdcpp binary resolution', () => {
  const where = { envDir: '/env', resourcesPath: '/app/resources', appPath: '/repo/apps/desktop', dataDir: '/data/image-gen', platform: 'darwin' as const, arch: 'arm64' }

  it('lists the candidates in order of preference and picks the first that exists', () => {
    expect(binaryCandidates('sd-server', where)).toEqual([
      '/env/sd-server',
      '/app/resources/image-engine/sd-server',
      '/repo/apps/desktop/resources/image-engine/darwin-arm64/sd-server',
      '/data/image-gen/bin/sd-server',
    ])
    expect(resolveSdBinary('sd-cli', where, (file) => file.startsWith('/data'))).toBe('/data/image-gen/bin/sd-cli')
    expect(resolveSdBinary('sd-cli', where, () => false)).toBeNull()
  })

  it('uses the .exe name on Windows', () => {
    expect(binaryCandidates('sd-cli', { ...where, platform: 'win32' })[0]).toMatch(/sd-cli\.exe$/)
  })
})
