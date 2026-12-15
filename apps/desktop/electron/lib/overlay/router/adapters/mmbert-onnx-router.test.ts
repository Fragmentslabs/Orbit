import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import manifest from '../model/router-model.json'
import { describeIntentRouterConformance } from '../testing/intent-router-conformance'
import { MmbertOnnxRouter } from './mmbert-onnx-router'

/** Needs the real weights: set ORBIT_ROUTER_MODEL_DIR to a folder with tokenizer.json and onnx/model_int8.onnx. */
const dir = process.env.ORBIT_ROUTER_MODEL_DIR
const have = Boolean(dir) && fs.existsSync(path.join(dir as string, 'onnx', 'model_int8.onnx'))
const create = () =>
  new MmbertOnnxRouter({ modelDir: dir as string, temperature: manifest.temperature, threshold: manifest.threshold })

describe.skipIf(!have)('MmbertOnnxRouter on the real int8 model', () => {
  describeIntentRouterConformance('mmbert-small-int8', create, { confident: 'abre o spotify', nonsense: 'quando foi a revolução francesa e por que ela importa hoje' })

  it.each([
    ['abre o Spotify', 'open_application'],
    ['open Visual Studio Code', 'open_application'],
    ['abaixa o volume', 'system_volume'],
    ['set the volume to 30 percent', 'system_volume'],
  ])('reads %s as %s', async (utterance, intent) => {
    const router = create()
    const result = await router.route({ utterance })
    expect(result.intent).toBe(intent)
    expect(result.abstain).toBe(false)
    await router.dispose()
  })

  it('loads lazily and releases on dispose', async () => {
    const router = create()
    expect(router.loaded).toBe(false)
    await router.route({ utterance: 'abre o figma' })
    expect(router.loaded).toBe(true)
    await router.dispose()
    expect(router.loaded).toBe(false)
  })
})
