/**
 * Extracts openWakeWord embeddings for the TRAINING voices (see src/eval/splits.ts) under several
 * acoustic conditions and writes models/oww-train/{features.f32,index.json}.
 */
import fs from "node:fs"
import path from "node:path"
import { loadFeatureModels, FeatureExtractor, CHUNK, silenceEmbedding } from "../src/adapters/openwakeword-features.ts"
import { buildTrial, loadClip, loadManifest } from "../src/eval/audio-set.ts"
import { isTrainVoice } from "../src/eval/splits.ts"
import { applyCondition, rms, type ConditionName } from "../src/audio/conditions.ts"
import { root } from "../src/eval/candidates.ts"
import { hashSeed, mulberry32, shuffle } from "./lib/rng.ts"

const out = path.join(root, "models/oww-train")
fs.mkdirSync(out, { recursive: true })
const models = await loadFeatureModels(path.join(root, "models/openwakeword/melspectrogram.onnx"), path.join(root, "models/openwakeword/embedding_model.onnx"), 2)
const fx = new FeatureExtractor(models)
const shard = Number(process.argv[2] ?? 0)
const shards = Number(process.argv[3] ?? 1)
const all = loadManifest().filter(isTrainVoice)
const manifest = all.filter((_, i) => i % shards === shard)
const babble = shuffle(all.filter((m) => m.kind === "negative"), mulberry32(3)).slice(0, 8).map((m) => loadClip(m.id))
const fd = fs.openSync(path.join(out, `features-${shard}.f32`), "w")
const index: any[] = []
let offset = 0 // in embeddings

async function embed(samples: Int16Array): Promise<Float32Array[]> {
  fx.reset()
  const res: Float32Array[] = []
  const padded = new Int16Array(Math.ceil(samples.length / CHUNK) * CHUNK)
  padded.set(samples)
  for (let i = 0; i < padded.length; i += CHUNK) res.push(await fx.pushChunk(padded.subarray(i, i + CHUNK)))
  return res
}
function write(meta: any, embs: Float32Array[]) {
  const buf = new Float32Array(embs.length * 96)
  embs.forEach((e, i) => buf.set(e, i * 96))
  fs.writeSync(fd, Buffer.from(buf.buffer))
  index.push({ ...meta, offset, n: embs.length })
  offset += embs.length
}

const POS_CONDS: ConditionName[] = ["clean", "laptop", "pink10", "babble10"]
let k = 0
for (const m of manifest) {
  if (m.kind === "in-sentence") continue // contains the real word: neither positive nor negative
  if (m.kind === "positive" && !m.orbitLast) continue // word end not labelled
  const rnd = mulberry32(hashSeed(m.id))
  if (m.kind === "negative") {
    const conds: ConditionName[] = rnd() < 0.4 ? ["clean", rnd() < 0.5 ? "laptop" : "pink10"] : ["clean"]
    for (const cond of conds) {
      const clip = loadClip(m.id)
      const y = applyCondition(clip, cond, hashSeed(m.id + cond), { speechRms: Math.max(1e-4, rms(clip)), babbleSources: babble })
      const pcm = new Int16Array(y.length)
      for (let i = 0; i < y.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(y[i] * 32767)))
      write({ id: m.id, kind: "negative", cond, speechStartMs: 0, speechEndMs: 0 }, await embed(pcm))
    }
  } else {
    const conds = m.kind === "positive" ? POS_CONDS : (["clean", "laptop"] as ConditionName[])
    for (const cond of conds) {
      const t = buildTrial(m, cond, babble)
      write({ id: m.id, kind: m.kind, cond, speechStartMs: t.speechStartMs, speechEndMs: t.speechEndMs, lang: m.lang, category: m.category }, await embed(t.samples))
    }
  }
  if (++k % 50 === 0) console.log(`${k}/${manifest.length} clips, ${offset} embeddings`)
}
fs.closeSync(fd)
const sil = await silenceEmbedding(models)
fs.writeFileSync(path.join(out, `index-${shard}.json`), JSON.stringify({ silence: Array.from(sil), clips: index }))
console.log("done", index.length, "sequences", offset, "embeddings")
