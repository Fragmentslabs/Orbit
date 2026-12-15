import fs from "node:fs"
const f = process.argv[2]
const r = JSON.parse(fs.readFileSync(f, "utf8"))
const group = (keyFn: (t: any) => string, filter: (t: any) => boolean) => {
  const m = new Map<string, [number, number]>()
  for (const t of r.trials.filter(filter)) { const k = keyFn(t); const v = m.get(k) ?? [0, 0]; v[0] += t.hit ? 1 : 0; v[1]++; m.set(k, v) }
  return [...m].sort().map(([k, [h, n]]) => `${k.padEnd(40)} ${(100 * h / n).toFixed(1).padStart(5)}%  (${h}/${n})`).join("\n")
}
console.log("POSITIVE by voice-lang/cond\n" + group((t) => `${t.engine}:${t.lang}-voice ${t.cond}`, (t) => t.kind === "positive"))
console.log("\nPOSITIVE by voice (clean)\n" + group((t) => `${t.engine}:${t.voice}`, (t) => t.kind === "positive" && t.cond === "clean"))
console.log("\nNEAR-MISS trigger rate\n" + group((t) => `${t.category} ${t.cond}`, (t) => t.kind === "near-miss"))
console.log("\nIN-SENTENCE\n" + group((t) => `${t.category} ${t.cond}`, (t) => t.kind === "in-sentence"))
