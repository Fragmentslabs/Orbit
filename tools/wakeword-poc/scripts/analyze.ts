/**
 * Reads results/runs/*.json and writes results/summary.md + results/summary.json.
 *   node scripts/analyze.ts [--voices all|holdout]
 * Rates carry Wilson 95 % intervals; false accepts per hour carry the "rule of three" bound when zero.
 */
import fs from "node:fs"
import path from "node:path"
import { root } from "../src/eval/candidates.ts"
import { TRAIN_VOICES } from "../src/eval/splits.ts"

const subset = process.argv.includes("--holdout") ? "holdout" : "all"
const dir = path.join(root, "results/runs")
const wilson = (k: number, n: number): [number, number] => {
  if (n === 0) return [0, 0]
  const z = 1.96, p = k / n, d = 1 + (z * z) / n
  const c = p + (z * z) / (2 * n), w = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))
  return [Math.max(0, (c - w) / d), Math.min(1, (c + w) / d)]
}
const pct = (k: number, n: number) => (n ? `${((100 * k) / n).toFixed(1)}% [${wilson(k, n).map((x) => (x * 100).toFixed(0)).join("–")}] (n=${n})` : "–")
const quant = (xs: number[], q: number) => (xs.length ? xs.slice().sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))] : NaN)

/** Voice group used in the report. */
export function voiceGroup(t: { engine: string; voice: string; category: string }): string {
  const vl = /positive\/(en|pt)-voice/.exec(t.category)?.[1] ?? (/near-miss\/|in-sentence\//.test(t.category) ? undefined : undefined)
  if (t.engine === "say") {
    if (t.voice === "Luciana") return "pt-BR say (Luciana)"
    if (t.voice === "Joana") return "pt-PT say (Joana)"
    if (["Mónica", "Paulina"].includes(t.voice)) return "es accent say"
    if (["Rishi", "Tara", "Aman"].includes(t.voice)) return "en-IN say"
    return "en say (US/GB/AU/IE/ZA)"
  }
  return vl === "pt" || /\/pt$/.test(t.category) ? "pt Supertonic" : "en Supertonic"
}
const inSubset = (t: { engine: string; voice: string }) => subset === "all" || !TRAIN_VOICES.has(`${t.engine}:${t.voice}`)

const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json") && !f.includes("_tune") && !f.includes("_tag-"))
const rows: any[] = []
let md = `# Summary (${subset} voices)\n\n`
for (const f of files.sort()) {
  const r = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))
  const pos = r.trials.filter((t: any) => t.kind === "positive" && inSubset(t))
  const nm = r.trials.filter((t: any) => t.kind === "near-miss" && inSubset(t))
  const ins = r.trials.filter((t: any) => t.kind === "in-sentence" && inSubset(t))
  md += `## ${f.replace(".json", "")}\n\n`
  if (pos.length) {
    md += "| group | condition | detection rate |\n|---|---|---|\n"
    const keys = new Set<string>()
    for (const t of pos) keys.add(`${voiceGroup(t)}|${t.cond}`)
    for (const k of [...keys].sort()) {
      const [g, c] = k.split("|")
      const s = pos.filter((t: any) => voiceGroup(t) === g && t.cond === c)
      md += `| ${g} | ${c} | ${pct(s.filter((t: any) => t.hit).length, s.length)} |\n`
    }
    const lat = pos.filter((t: any) => t.hit && t.latencyMs != null && t.cond === "clean").map((t: any) => t.latencyMs)
    md += `\nLatency after the end of the word (clean, "Orbit" last): p50 ${quant(lat, 0.5)} ms, p90 ${quant(lat, 0.9)} ms (n=${lat.length})\n\n`
  }
  if (nm.length) md += `Near-miss triggers (clean): ${pct(nm.filter((t: any) => t.hit).length, nm.length)}\n\n`
  if (ins.length) md += `Real word inside a sentence (clean) detected: ${pct(ins.filter((t: any) => t.hit).length, ins.length)}\n\n`
  const negs = r.negatives.filter((n: any) => subset === "all" || !TRAIN_VOICES.has(n.stream.replace("-", ":")))
  if (negs.length) {
    md += "| negative stream group | condition | hours | false accepts | FA/hour |\n|---|---|---|---|---|\n"
    const conds = [...new Set<string>(negs.map((n: any) => n.cond))]
    for (const cond of conds) for (const lang of ["pt", "en", "all"]) {
      const s = negs.filter((n: any) => n.cond === cond && (lang === "all" || n.lang === lang))
      const h = s.reduce((a: number, n: any) => a + n.hours, 0)
      const k = s.reduce((a: number, n: any) => a + n.detections.length, 0)
      if (!h) continue
      md += `| ${lang} | ${cond} | ${h.toFixed(2)} | ${k} | ${k ? (k / h).toFixed(2) : `0 (< ${(3 / h).toFixed(2)} at 95%)`} |\n`
    }
    md += "\n"
  }
  rows.push({ file: f, trials: pos.length })
}
fs.writeFileSync(path.join(root, `results/summary-${subset}.md`), md)
console.log(md)
