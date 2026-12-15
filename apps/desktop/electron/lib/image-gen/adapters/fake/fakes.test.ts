import { describeGeneratorContract, describeUpscalerContract, sourcePng } from '../../contract/engine.contract'
import { generatorSpec, upscalerSpec } from '../../contract/fixtures'
import { FakeGenerator, FakeUpscaler } from './fakes'

// The fakes are the reference implementation of the engine ports.

describeGeneratorContract('fake', () => ({
  adapter: new FakeGenerator({ stepMs: 1 }),
  model: generatorSpec(),
  paths: { checkpoint: '/models/test-gen/model.gguf' },
}))

describeUpscalerContract('fake', () => ({
  adapter: new FakeUpscaler(),
  model: upscalerSpec(),
  paths: { upscale: '/models/test-up/up.pth' },
  source: sourcePng(16, 8),
}))
