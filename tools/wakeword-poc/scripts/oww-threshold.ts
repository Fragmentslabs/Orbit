/** Applies a threshold (and the 1.5 s refractory period) to the stored openWakeWord score traces -> results/runs/oww_t<thr>.json */
import fs from "node:fs"
import path from "node:path"
import { root } from "../src/eval/candidates.ts"

const thr = Number(process.argv[2])
const dir = path.join(root, "results/oww-traces")
const detect = (sc: [number, number][], from = 0): number[] => {
  const out: number[] = []
  let last = -1e9
  for (const [t, s] of sc) if (t >= from && s >= thr && t - last >= 1500) { out.push(t); last = t }
  return out
}
const trials = JSON.parse(fs.readFileSync(path.join(dir, "trials.json"), "utf8")).map((t: any) => {
  const d = detect(t.scores, t.speechStartMs)
  return { id: t.id, kind: t.kind, category: t.category, engine: t.engine, voice: t.voice, lang: t.lang, speed: t.speed, cond: t.cond, orbitLast: t.orbitLast, phrase: t.phrase,
    hit: d.length > 0, nDet: d.length, latencyMs: d.length && t.orbitLast ? d[0] - t.speechEndMs : null }
})
const negatives: any[] = []
for (const f of fs.readdirSync(dir).filter((f) => f.startsWith("neg-")))
  for (const n of JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))) negatives.push({ cond: n.cond, stream: n.stream, lang: n.lang, hours: n.hours, cpuMs: n.cpuMs, detections: detect(n.scores) })
fs.mkdirSync(path.join(root, "results/runs"), { recursive: true })
fs.writeFileSync(path.join(root, "results/runs", `oww_t${thr}.json`), JSON.stringify({ candidate: "oww", threshold: thr, boost: null, detectorId: "oww-orbit-head", trials, negatives }))
console.log("wrote oww_t" + thr)
