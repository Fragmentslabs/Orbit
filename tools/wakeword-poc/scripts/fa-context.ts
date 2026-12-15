/** Prints the text around each false accept of a run: node scripts/fa-context.ts <run file> [fraction] */
import fs from "node:fs"
import path from "node:path"
import { loadManifest } from "../src/eval/audio-set.ts"
const file = process.argv[2]
const fraction = Number(process.argv[3] ?? 1)
const r = JSON.parse(fs.readFileSync(file, "utf8"))
const manifest = loadManifest().filter((m) => m.kind === "negative")
for (const n of r.negatives) {
  const entries = manifest.filter((m) => `${m.engine}-${m.voice}` === n.stream)
  const use = entries.slice(0, Math.max(1, Math.round(entries.length * fraction)))
  const starts: number[] = []
  let t = 0
  for (const e of use) { starts.push(t); t += e.durationMs + 600 }
  for (const d of n.detections) {
    let i = starts.findLastIndex((s: number) => s <= d)
    const e = use[i]
    const frac = Math.min(1, (d - starts[i]) / e.durationMs)
    const words = e.text.split(/\s+/)
    const w = Math.min(words.length - 1, Math.floor(frac * words.length))
    console.log(`${n.stream} ${(d / 1000).toFixed(1)}s  …${words.slice(Math.max(0, w - 4), w + 2).join(" ")}…`)
  }
}
