/**
 * openWakeWord head evaluation on HELD-OUT voices only. The head is evaluated once and the score of every 80 ms
 * chunk is kept, so any threshold can be applied afterwards (scripts/oww-threshold.ts).
 *   node scripts/eval-oww.ts trials
 *   node scripts/eval-oww.ts neg <cond> <fraction> <stream>...
 */
import fs from "node:fs"
import path from "node:path"
import { OpenWakeWordDetector, loadHead } from "../src/adapters/openwakeword-detector.ts"
import { loadFeatureModels } from "../src/adapters/openwakeword-features.ts"
import { CONDITIONS, type ConditionName } from "../src/audio/conditions.ts"
import { root } from "../src/eval/candidates.ts"
import { buildNegativeStream, buildTrial, loadClip, loadManifest, type ManifestEntry } from "../src/eval/audio-set.ts"
import { isTrainVoice } from "../src/eval/splits.ts"
import { mulberry32, shuffle } from "./lib/rng.ts"

const [part, ...rest] = process.argv.slice(2)
const mdir = path.join(root, "models/openwakeword")
const models = await loadFeatureModels(path.join(mdir, "melspectrogram.onnx"), path.join(mdir, "embedding_model.onnx"), 1)
let scores: [number, number][] = []
const det = await OpenWakeWordDetector.create({ id: "oww-orbit-head", models, head: loadHead(path.join(root, "models/oww-head.json")), threshold: 2, onScore: (t, s) => scores.push([t, s]) })
const manifest = loadManifest().filter((m) => !isTrainVoice(m))
const babble = shuffle(loadManifest().filter((m) => m.kind === "negative"), mulberry32(5)).slice(0, 12).map((m) => loadClip(m.id))
const outDir = path.join(root, "results/oww-traces")
fs.mkdirSync(outDir, { recursive: true })

async function feed(x: Int16Array) {
  det.reset()
  scores = []
  const c0 = process.cpuUsage()
  for (let i = 0; i < x.length; i += 512) await det.accept(x.subarray(i, Math.min(x.length, i + 512)))
  const c = process.cpuUsage(c0)
  return { scores, cpuMs: (c.user + c.system) / 1000 }
}

if (part === "trials") {
  const trials: any[] = []
  for (const m of manifest.filter((m) => m.kind !== "negative")) {
    const conds: ConditionName[] = m.kind === "positive" ? CONDITIONS : ["clean"]
    for (const cond of conds) {
      const t = buildTrial(m, cond, babble)
      const { scores: sc } = await feed(t.samples)
      trials.push({ id: m.id, kind: m.kind, category: m.category, engine: m.engine, voice: m.voice, lang: m.lang, speed: m.speed, cond, orbitLast: !!m.orbitLast, phrase: m.text, speechStartMs: t.speechStartMs, speechEndMs: t.speechEndMs, scores: sc })
    }
  }
  fs.writeFileSync(path.join(outDir, "trials.json"), JSON.stringify(trials))
  console.log("trials", trials.length)
} else if (part === "neg") {
  const [cond, fraction, ...streams] = rest
  const groups = new Map<string, ManifestEntry[]>()
  for (const m of manifest.filter((m) => m.kind === "negative")) groups.set(`${m.engine}-${m.voice}`, [...(groups.get(`${m.engine}-${m.voice}`) ?? []), m])
  const res: any[] = []
  for (const s of streams) {
    const entries = groups.get(s)!
    const use = entries.slice(0, Math.max(1, Math.round(entries.length * Number(fraction))))
    const stream = buildNegativeStream(use, cond as ConditionName, babble, s)
    const { scores: sc, cpuMs } = await feed(stream)
    res.push({ cond, stream: s, lang: use[0].lang, hours: stream.length / 16000 / 3600, cpuMs, scores: sc.filter(([, v]) => v >= 0.2) })
    console.log("neg", cond, s, (stream.length / 57600000).toFixed(2), "h")
  }
  fs.writeFileSync(path.join(outDir, `neg-${cond}-${streams.join("+")}.json`), JSON.stringify(res))
}
