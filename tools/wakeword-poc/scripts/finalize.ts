/** Builds audio/manifest.json from the rendered clips: duration and speech span (energy based). */
import fs from "node:fs"
import path from "node:path"
import { readWav } from "../src/audio/wav.ts"
import type { Job } from "./plan-jobs.ts"

const root = path.resolve(import.meta.dirname, "..")
const jobs: Job[] = fs.readFileSync(path.join(root, "audio/jobs.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l))
const manifest: any[] = []
let missing = 0
for (const j of jobs) {
  const file = path.join(root, "audio/wav", j.id + ".wav")
  if (!fs.existsSync(file)) { missing++; continue }
  const w = readWav(file)
  const hop = 160
  const frames = Math.floor(w.samples.length / hop)
  const db: number[] = []
  for (let f = 0; f < frames; f++) {
    let s = 0
    for (let i = 0; i < hop; i++) { const v = w.samples[f * hop + i] / 32768; s += v * v }
    db.push(10 * Math.log10(s / hop + 1e-12))
  }
  const peak = Math.max(...db)
  const thr = peak - 35
  let first = db.findIndex((v) => v > thr)
  let last = db.length - 1 - [...db].reverse().findIndex((v) => v > thr)
  if (first < 0) { first = 0; last = db.length - 1 }
  manifest.push({ ...j, durationMs: Math.round((w.samples.length / 16000) * 1000), speechStartMs: first * 10, speechEndMs: (last + 1) * 10 })
}
fs.writeFileSync(path.join(root, "audio/manifest.json"), JSON.stringify(manifest))
const hours = (k: string) => manifest.filter((m) => m.kind === k).reduce((a, m) => a + m.durationMs, 0) / 3.6e6
console.log({ clips: manifest.length, missing, negativeHours: hours("negative").toFixed(2), positives: manifest.filter((m) => m.kind === "positive").length })
