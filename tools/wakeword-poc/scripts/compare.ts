/**
 * Compact comparison tables over the final runs -> results/comparison.md
 *   node scripts/compare.ts <run name>...   (names without .json, from results/runs/)
 * Each table is computed twice: all voices, and held-out voices only (the openWakeWord head never saw them).
 */
import fs from "node:fs"
import path from "node:path"
import { root } from "../src/eval/candidates.ts"
import { TRAIN_VOICES } from "../src/eval/splits.ts"

const names = process.argv.slice(2)
const wilson = (k: number, n: number): [number, number] => {
  const z = 1.96, p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), w = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))
  return [Math.max(0, (c - w) / d), Math.min(1, (c + w) / d)]
}
const rate = (k: number, n: number) => (n ? `${Math.round((100 * k) / n)}% (${Math.round(wilson(k, n)[0] * 100)}–${Math.round(wilson(k, n)[1] * 100)})` : "–")
const quant = (xs: number[], q: number) => (xs.length ? xs.slice().sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))] : NaN)

const group = (t: any): string => {
  if (t.engine === "say") {
    if (t.voice === "Luciana") return "pt-BR say (Luciana)"
    if (t.voice === "Joana") return "pt-PT say (Joana)"
    if (["Mónica", "Paulina"].includes(t.voice)) return "es-accent say"
    if (["Rishi", "Tara", "Aman"].includes(t.voice)) return "en-IN say"
    return "en say US/GB/AU/IE/ZA"
  }
  return /pt-voice/.test(t.category) ? "pt Supertonic" : "en Supertonic"
}
const GROUPS = ["en say US/GB/AU/IE/ZA", "en-IN say", "en Supertonic", "pt-BR say (Luciana)", "pt Supertonic", "pt-PT say (Joana)", "es-accent say"]
const SAME_STEM = new Set(["orbita", "órbita", "a órbita da Terra", "orbitar", "orbitando", "or bit", "o bit", "orbital", "exorbitant", "Corbett", "Orbitz", "morbid", "okay, orbit nothing"])

let md = "# Comparison of final runs\n\nAll rates: % (Wilson 95 % interval). Synthetic voices only.\n"
for (const subset of ["all", "heldout"] as const) {
  const keep = (t: { engine: string; voice: string }) => subset === "all" || !TRAIN_VOICES.has(`${t.engine}:${t.voice}`)
  const runs = names.map((n) => ({ n, r: JSON.parse(fs.readFileSync(path.join(root, "results/runs", n + ".json"), "utf8")) }))
  md += `\n## Voices: ${subset === "all" ? "all" : "held-out only"}\n`
  for (const cond of ["clean", "laptop", "pink10", "babble10", "music10", "far"]) {
    md += `\n### Detection rate, condition ${cond}\n\n| run | ${GROUPS.join(" | ")} |\n|---|${GROUPS.map(() => "---").join("|")}|\n`
    for (const { n, r } of runs) {
      const cells = GROUPS.map((g) => {
        const s = r.trials.filter((t: any) => t.kind === "positive" && t.cond === cond && keep(t) && group(t) === g)
        return rate(s.filter((t: any) => t.hit).length, s.length)
      })
      md += `| ${n} | ${cells.join(" | ")} |\n`
    }
  }
  md += `\n### False accepts on negative speech and latency\n\n| run | cond | hours (pt/en) | FA | FA/h (pt) | FA/h (en) | FA/h (all) | latency p50/p90 ms | near-miss different sound | near-miss same stem | real word in sentence |\n|---|---|---|---|---|---|---|---|---|---|---|\n`
  for (const { n, r } of runs) {
    const lat = r.trials.filter((t: any) => t.kind === "positive" && t.cond === "clean" && t.hit && t.latencyMs != null && keep(t)).map((t: any) => t.latencyMs)
    const nm = r.trials.filter((t: any) => t.kind === "near-miss" && keep(t))
    const diff = nm.filter((t: any) => !SAME_STEM.has(t.phrase)), same = nm.filter((t: any) => SAME_STEM.has(t.phrase))
    const ins = r.trials.filter((t: any) => t.kind === "in-sentence" && keep(t))
    const conds = [...new Set<string>(r.negatives.map((x: any) => x.cond))]
    for (const cond of conds.length ? conds : ["–"]) {
      const negs = r.negatives.filter((x: any) => x.cond === cond && keep({ engine: x.stream.split("-")[0], voice: x.stream.split("-").slice(1).join("-") }))
      const agg = (lang?: string) => {
        const s = negs.filter((x: any) => !lang || x.lang === lang)
        const h = s.reduce((a: number, x: any) => a + x.hours, 0), k = s.reduce((a: number, x: any) => a + x.detections.length, 0)
        return { h, k }
      }
      const fmt = (a: { h: number; k: number }) => (a.h ? (a.k ? (a.k / a.h).toFixed(2) : `0 (<${(3 / a.h).toFixed(1)})`) : "–")
      const pt = agg("pt"), en = agg("en"), all = agg()
      md += `| ${n} | ${cond} | ${pt.h.toFixed(1)}/${en.h.toFixed(1)} | ${all.k} | ${fmt(pt)} | ${fmt(en)} | ${fmt(all)} | ${quant(lat, 0.5)}/${quant(lat, 0.9)} | ${rate(diff.filter((t: any) => t.hit).length, diff.length)} | ${rate(same.filter((t: any) => t.hit).length, same.length)} | ${rate(ins.filter((t: any) => t.hit).length, ins.length)} |\n`
    }
  }
}
fs.writeFileSync(path.join(root, "results/comparison.md"), md)
console.log("wrote results/comparison.md")
