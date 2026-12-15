/** Greedy-decodes short clips with the KWS zipformer used as a plain small ASR: shows which BPE pieces it hears for "Orbit". */
import path from "node:path"
import { createRequire } from "node:module"
import { readWav } from "../src/audio/wav.ts"
import { pcm16ToFloat } from "../src/audio/resample.ts"
import { loadManifest } from "../src/eval/audio-set.ts"
import { root } from "../src/eval/candidates.ts"
const sherpa = createRequire(import.meta.url)("sherpa-onnx-node")
const dir = path.join(root, "models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01")
const c = "epoch-12-avg-2-chunk-16-left-64"
const rec = new sherpa.OnlineRecognizer({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: { transducer: { encoder: path.join(dir, `encoder-${c}.int8.onnx`), decoder: path.join(dir, `decoder-${c}.int8.onnx`), joiner: path.join(dir, `joiner-${c}.int8.onnx`) }, tokens: path.join(dir, "tokens.txt"), numThreads: 1, provider: "cpu" },
  decodingMethod: "greedy_search",
})
const filter = process.argv[2] ?? "Orbit"
const m = loadManifest().filter((e) => e.kind === "positive" && e.text === filter && e.speed === 1 && /native/.test(e.category))
const seen = new Map<string, number>()
for (const e of m) {
  const s = rec.createStream()
  const w = readWav(path.join(root, "audio/wav", e.id + ".wav"))
  s.acceptWaveform({ sampleRate: 16000, samples: pcm16ToFloat(w.samples) })
  s.acceptWaveform({ sampleRate: 16000, samples: new Float32Array(16000) })
  while (rec.isReady(s)) rec.decode(s)
  const r = rec.getResult(s)
  const key = `${e.engine}:${e.lang}-voice:${e.voice} -> ${r.tokens.join(" ")}`
  console.log(key)
  seen.set(r.tokens.join(" "), (seen.get(r.tokens.join(" ")) ?? 0) + 1)
}
console.log([...seen].sort((a, b) => b[1] - a[1]))
