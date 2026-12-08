import {
  GtcrnWorkletNode,
  RnnoiseWorkletNode,
  loadGtcrn,
  loadRnnoise,
} from "@sapphi-red/web-noise-suppressor"
import gtcrnWorkletUrl from "@sapphi-red/web-noise-suppressor/gtcrnWorklet.js?url"
import gtcrnWasmUrl from "@sapphi-red/web-noise-suppressor/gtcrn.wasm?url"
import rnnoiseWorkletUrl from "@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url"
import rnnoiseWasmUrl from "@sapphi-red/web-noise-suppressor/rnnoise.wasm?url"
import rnnoiseSimdWasmUrl from "@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url"
import type { NoiseSuppressorProvider } from "./port"
import { NoiseSuppressorRegistry } from "./registry"

/** RNNoise (Xiph): tiny and light on CPU; works at 48 kHz. */
const rnnoise: NoiseSuppressorProvider = {
  id: "rnnoise",
  sampleRate: 48000,
  async create(context) {
    const [wasmBinary] = await Promise.all([
      loadRnnoise({ url: rnnoiseWasmUrl, simdUrl: rnnoiseSimdWasmUrl }),
      context.audioWorklet.addModule(rnnoiseWorkletUrl),
    ])
    const node = new RnnoiseWorkletNode(context, { maxChannels: 1, wasmBinary })
    return { node, dispose: () => node.destroy() }
  },
}

/** GTCRN: a small neural denoiser, cleaner than RNNoise on changing noise (keyboard, voices); 16 kHz. */
const gtcrn: NoiseSuppressorProvider = {
  id: "gtcrn",
  sampleRate: 16000,
  async create(context) {
    const [wasmBinary] = await Promise.all([
      loadGtcrn({ url: gtcrnWasmUrl }),
      context.audioWorklet.addModule(gtcrnWorkletUrl),
    ])
    const node = new GtcrnWorkletNode(context, { maxChannels: 1, wasmBinary })
    return { node, dispose: () => node.destroy() }
  },
}

/** The suppressors of this build. A new one is a provider above plus one line here. */
export const noiseSuppressors = new NoiseSuppressorRegistry().register(rnnoise).register(gtcrn)
