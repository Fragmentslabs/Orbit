import fs from "node:fs"
import path from "node:path"
const dir = path.resolve(import.meta.dirname, "../results/runs")
for (const f of fs.readdirSync(dir).filter((f) => f.includes(process.argv[2] ?? "negtune") || (process.argv[2] === "nb" && f.includes("_nb"))).sort()) {
  const r = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))
  if (!r.negatives.length) continue
  const by: Record<string, { h: number; k: number }> = {}
  for (const n of r.negatives) { const v = (by[n.lang] ??= { h: 0, k: 0 }); v.h += n.hours; v.k += n.detections.length }
  const h = Object.values(by).reduce((a, v) => a + v.h, 0), k = Object.values(by).reduce((a, v) => a + v.k, 0)
  console.log(f.replace(".json", "").padEnd(36), Object.entries(by).map(([l, v]) => `${l}: ${v.k}/${v.h.toFixed(2)}h=${(v.k / v.h).toFixed(1)}/h`).join("  "), ` all: ${k}/${h.toFixed(2)}h = ${(k / h).toFixed(1)}/h`)
}
