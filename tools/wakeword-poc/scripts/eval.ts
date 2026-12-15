/**
 * One detector configuration over the whole audio set.
 *   node scripts/eval.ts <candidate> <threshold> <boost> [--neg-conds clean,laptop] [--no-trials] [--neg-fraction 1]
 * Writes results/runs/<candidate>_t<thr>_b<boost>.json
 */
import fs from "node:fs"
import path from "node:path"
import { CONDITIONS, type ConditionName } from "../src/audio/conditions.ts"
import { buildSherpa, root, SHERPA_CANDIDATES } from "../src/eval/candidates.ts"
import { buildNegativeStream, buildTrial, loadClip, loadManifest, type ManifestEntry } from "../src/eval/audio-set.ts"
import { runStream } from "../src/eval/run.ts"
import { mulberry32, shuffle } from "./lib/rng.ts"
import { GatedDetector, SileroGate } from "../src/adapters/gated-detector.ts"
import { EnergyGate } from "../src/adapters/energy-gate.ts"

const [cand, thrS, boostS, ...rest] = process.argv.slice(2)
const flag = (n: string, d: string) => (rest.includes(`--${n}`) ? rest[rest.indexOf(`--${n}`) + 1] : d)
const threshold = Number(thrS)
const boost = Number(boostS)
const negConds = flag("neg-conds", "clean,laptop").split(",").filter(Boolean) as ConditionName[]
const trialConds = flag("trial-conds", CONDITIONS.join(",")).split(",").filter(Boolean) as ConditionName[]
const negFraction = Number(flag("neg-fraction", "1"))
const noTrials = rest.includes("--no-trials")
const noNeg = rest.includes("--no-neg")

const onlyEngine = flag("engine", "")
const tag = flag("tag", "")
const gatedTag = flag("gate", "") ? `_gate-${flag("gate", "")}` : ""
const blanksTag = Number(flag("blanks", "1")) !== 1 ? `_nb${flag("blanks", "1")}` : ""
const manifest = loadManifest().filter((m) => !onlyEngine || m.engine === onlyEngine)
const c = SHERPA_CANDIDATES[cand]
if (!c) throw new Error(`unknown candidate ${cand}`)
const blanks = Number(flag("blanks", "1"))
const gateKind = flag("gate", "")
const gated = gateKind !== ""
const inner = buildSherpa(c, { threshold, boost, numTrailingBlanks: blanks })
const det = gated ? new GatedDetector({ inner, gateName: gateKind, gate: gateKind === "energy" ? new EnergyGate() : new SileroGate({ model: path.join(root, "models/silero_vad.onnx") }) }) : inner

const rnd = mulberry32(5)
const babblePool = shuffle(manifest.filter((m) => m.kind === "negative"), rnd).slice(0, 12).map((m) => loadClip(m.id))
const result: any = { candidate: cand, threshold, boost, detectorId: det.id, trials: [], negatives: [] }

if (!noTrials) {
  const trialEntries = manifest.filter((m) => m.kind !== "negative")
  const t0 = Date.now()
  for (const m of trialEntries) {
    const conds = m.kind === "positive" ? trialConds : (["clean"] as ConditionName[])
    for (const cond of conds) {
      const t = buildTrial(m, cond, babblePool)
      const { detections } = await runStream(det, t.samples)
      // a detection counts if it fires from the start of speech until the end of the padded tail
      const inWindow = detections.filter((d) => d.timestampMs >= t.speechStartMs)
      const first = inWindow[0]
      result.trials.push({
        id: m.id, kind: m.kind, category: m.category, engine: m.engine, voice: m.voice, lang: m.lang, speed: m.speed, cond,
        orbitLast: !!m.orbitLast, phrase: m.text,
        hit: inWindow.length > 0, nDet: detections.length,
        latencyMs: first && m.orbitLast ? first.timestampMs - t.speechEndMs : null,
      })
    }
  }
  console.log(`trials ${result.trials.length} in ${((Date.now() - t0) / 1000).toFixed(1)}s`)
}

if (!noNeg) {
  const negs = manifest.filter((m) => m.kind === "negative")
  const groups = new Map<string, ManifestEntry[]>()
  for (const m of negs) {
    const k = `${m.engine}-${m.voice}`
    groups.set(k, [...(groups.get(k) ?? []), m])
  }
  for (const cond of negConds) {
    for (const [key, entries] of groups) {
      const use = entries.slice(0, Math.max(1, Math.round(entries.length * negFraction)))
      const stream = buildNegativeStream(use, cond, babblePool, key)
      const { detections, cpuMs } = await runStream(det, stream)
      result.negatives.push({
        cond, stream: key, lang: use[0].lang, hours: stream.length / 16000 / 3600, cpuMs, gatedFraction: gated ? (det as any).gatedSamples / stream.length : null,
        detections: detections.map((d) => d.timestampMs),
      })
      const h = stream.length / 16000 / 3600
      console.log(`neg ${cond} ${key}: ${h.toFixed(2)} h, ${detections.length} detections, cpu ${(cpuMs / 1000).toFixed(1)}s`)
    }
  }
}
det.dispose()
const outDir = path.join(root, "results/runs")
fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(path.join(outDir, `${cand}_t${threshold}_b${boost}${blanksTag}${gatedTag}${tag ? "_" + tag : ""}.json`), JSON.stringify(result))
