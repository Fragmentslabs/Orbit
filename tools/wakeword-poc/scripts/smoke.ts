import path from "node:path"
import { SherpaKwsDetector } from "../src/adapters/sherpa-kws-detector.ts"
import { readWav } from "../src/audio/wav.ts"
const dir = path.resolve("models/sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20")
const m = (n: string) => path.join(dir, n)
const d = new SherpaKwsDetector({
  id: "t", model: { encoder: m("encoder-epoch-13-avg-2-chunk-16-left-64.int8.onnx"), decoder: m("decoder-epoch-13-avg-2-chunk-16-left-64.onnx"), joiner: m("joiner-epoch-13-avg-2-chunk-16-left-64.int8.onnx"), tokens: m("tokens.txt") },
  keywordLines: ["AO1 R B AH0 T @orbit"],
})
const w = readWav(process.argv[2])
console.log(w.sampleRate, w.samples.length)
for (let i = 0; i < w.samples.length; i += 1600) console.log(d.accept(w.samples.subarray(i, i + 1600)))
