/**
 * One CPU/RSS measurement in its own process (so RSS is not polluted by earlier runs).
 *   node scripts/bench-one.ts <detector> <stream> <seconds> <paced|fast>
 * detector: vad | zhen-c16 | zhen-c8 | giga | oww | zhen-c16+vad | oww+vad
 * stream:   quiet | speech100 | duty10 | duty30
 * Prints one JSON line. Never touches a microphone: the audio is synthetic, from audio/wav.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createRequire } from "node:module"
import { buildSherpa, root, SHERPA_CANDIDATES } from "../src/eval/candidates.ts"
import { loadClip, loadManifest } from "../src/eval/audio-set.ts"
import { GatedDetector, SileroGate } from "../src/adapters/gated-detector.ts"
import { EnergyGate } from "../src/adapters/energy-gate.ts"
import { OpenWakeWordDetector, loadHead } from "../src/adapters/openwakeword-detector.ts"
import { loadFeatureModels } from "../src/adapters/openwakeword-features.ts"
import { pinkNoise } from "../src/audio/conditions.ts"
import { mulberry32 } from "./lib/rng.ts"
import type { WakeWordDetector } from "../src/ports/wake-word-detector.ts"

const [detName, streamName, secondsS, mode] = process.argv.slice(2)
const seconds = Number(secondsS)
const FRAME = 512
const rssMb = () => process.memoryUsage.rss() / 1048576
const baselineRss = rssMb()

// ---- audio (built before the measurement starts)
const total = seconds * 16000
const x = new Float32Array(total)
const rnd = mulberry32(99)
const noise = pinkNoise(total, rnd)
const noiseGain = 0.0035 // about -49 dBFS RMS: a quiet room with a laptop mic
for (let i = 0; i < total; i++) x[i] = noise[i] * noiseGain
const frac = streamName === "speech100" ? 1 : streamName === "duty30" ? 0.3 : streamName === "duty10" ? 0.1 : 0
if (frac > 0) {
  const speech = loadManifest().filter((m) => m.kind === "negative" && m.voice === "Luciana")
  let si = 0
  const burst = 6 * 16000 // 6 s bursts
  const period = Math.round(burst / frac)
  for (let start = 0; start < total; start += period) {
    let o = start
    while (o < Math.min(total, start + burst)) {
      const c = loadClip(speech[si++ % speech.length].id)
      for (let i = 0; i < c.length && o + i < Math.min(total, start + burst); i++) x[o + i] += c[i] * 0.5
      o += c.length
    }
  }
}
const pcm = new Int16Array(total)
for (let i = 0; i < total; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767)))

// ---- detector
const t0 = performance.now()
const silero = path.join(root, "models/silero_vad.onnx")
let det: WakeWordDetector
let modelBytes = 0
const size = (...fs_: string[]) => fs_.reduce((a, f) => a + fs.statSync(f).size, 0)
const sherpaSize = (c: string, int8: boolean) => {
  const cand = SHERPA_CANDIDATES[c]
  const d = buildSherpa(cand, { threshold: 0.2, boost: 1.5, int8 })
  d.dispose()
}
void sherpaSize
const base = detName.replace("+vad", "").replace("+energy", "")
if (base === "vad") {
  // Silero alone: wrap a null inner detector so the gate's own cost is what we measure
  const inner: WakeWordDetector = { id: "null", samplesConsumed: 0, accept: async () => [], reset() {}, dispose() {} }
  det = new GatedDetector({ inner, gateName: "silero", gate: new SileroGate({ model: silero }) })
  modelBytes = size(silero)
} else {
  let inner: WakeWordDetector
  if (base === "oww") {
    const mdir = path.join(root, "models/openwakeword")
    const models = await loadFeatureModels(path.join(mdir, "melspectrogram.onnx"), path.join(mdir, "embedding_model.onnx"), 1)
    inner = await OpenWakeWordDetector.create({ id: "oww", models, head: loadHead(path.join(root, "models/oww-head.json")), threshold: 0.9 })
    modelBytes = size(path.join(mdir, "melspectrogram.onnx"), path.join(mdir, "embedding_model.onnx"), path.join(root, "models/oww-head.json"))
  } else {
    const key = base === "zhen-c16" ? "zhen-all" : base === "zhen-c8" ? "zhen-all-c8" : "giga-all"
    inner = buildSherpa(SHERPA_CANDIDATES[key], { threshold: 0.2, boost: 1.5 })
    const dir = path.join(root, "models", key.startsWith("zhen") ? "sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20" : "sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01")
    const chunk = base === "zhen-c8" ? 8 : 16
    const names = fs.readdirSync(dir).filter((f) => f.includes(`chunk-${chunk}`) && (f.includes(".int8.") || f.startsWith("decoder")) && f.endsWith(".onnx") && !(f.startsWith("decoder") && f.includes(".int8.") && key.startsWith("zhen")))
    modelBytes = size(...names.map((n) => path.join(dir, n)), path.join(dir, "tokens.txt"))
  }
  if (detName.endsWith("+vad")) {
    det = new GatedDetector({ inner, gateName: "silero", gate: new SileroGate({ model: silero }) })
    modelBytes += size(silero)
  } else if (detName.endsWith("+energy")) {
    det = new GatedDetector({ inner, gateName: "energy", gate: new EnergyGate() })
  } else det = inner
}
await det.accept(new Int16Array(FRAME)) // first inference
const startupMs = performance.now() - t0
det.reset()
const afterLoadRss = rssMb()

// ---- run
const cpu0 = process.cpuUsage()
const w0 = performance.now()
let dets = 0
let rssSamples: number[] = []
if (mode === "paced") {
  const frameMs = (FRAME / 16000) * 1000
  let n = 0
  for (let i = 0; i + FRAME <= total; i += FRAME, n++) {
    const due = w0 + n * frameMs
    const wait = due - performance.now()
    if (wait > 1) await new Promise((r) => setTimeout(r, wait))
    dets += (await det.accept(pcm.subarray(i, i + FRAME))).length
    if (n % 250 === 0) rssSamples.push(rssMb())
  }
} else {
  for (let i = 0; i + FRAME <= total; i += FRAME) {
    dets += (await det.accept(pcm.subarray(i, i + FRAME))).length
    if ((i / FRAME) % 2500 === 0) rssSamples.push(rssMb())
  }
}
const wallMs = performance.now() - w0
const cpu = process.cpuUsage(cpu0)
const cpuS = (cpu.user + cpu.system) / 1e6
const ru = process.resourceUsage()
console.log(
  JSON.stringify({
    detector: detName, stream: streamName, mode, audioSeconds: seconds, wallS: +(wallMs / 1000).toFixed(1), cpuS: +cpuS.toFixed(2),
    cpuPercentOfOneCore: +((100 * cpuS) / (wallMs / 1000)).toFixed(2), cpuSecondsPerAudioHour: +((cpuS / seconds) * 3600).toFixed(1),
    detections: dets, startupMs: Math.round(startupMs), baselineRssMb: Math.round(baselineRss), afterLoadRssMb: Math.round(afterLoadRss),
    steadyRssMb: Math.round(rssSamples.slice(Math.floor(rssSamples.length / 2)).reduce((a, b) => a + b, 0) / Math.max(1, rssSamples.slice(Math.floor(rssSamples.length / 2)).length)),
    peakRssMb: Math.round(ru.maxRSS / 1024 / (process.platform === "darwin" ? 1 : 1)), modelMb: +(modelBytes / 1048576).toFixed(2),
    gatedFraction: (det as any).gatedSamples != null ? +((det as any).gatedSamples / total).toFixed(3) : null,
    loadavg1: +os.loadavg()[0].toFixed(1),
  }),
)
det.dispose()
void createRequire
