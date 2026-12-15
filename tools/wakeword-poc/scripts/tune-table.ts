import fs from "node:fs"
import path from "node:path"
const dir = path.resolve(import.meta.dirname, "../results/runs")
const files = fs.readdirSync(dir).filter((f) => f.includes(process.argv[2] ?? "_tune"))
const rate = (xs: any[]) => (xs.length ? (100 * xs.filter((t) => t.hit).length / xs.length).toFixed(0).padStart(3) : "  -")
console.log("config".padEnd(34), "EN:clean lap pink | PTBR(Luciana):clean lap pink | PT-all:clean | near-miss | in-sent")
for (const f of files.sort()) {
  const r = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))
  const p = r.trials.filter((t: any) => t.kind === "positive")
  const en = (c: string) => p.filter((t: any) => /en-voice/.test(t.category) && t.cond === c && t.engine === "say" && !["Rishi", "Tara", "Aman", "Fred"].includes(t.voice) && /native/.test(t.category))
  const lu = (c: string) => p.filter((t: any) => t.voice === "Luciana" && t.cond === c && /native/.test(t.category))
  const ptAll = p.filter((t: any) => /pt-voice/.test(t.category) && t.cond === "clean" && /native|spelling/.test(t.category) && t.voice !== "Joana")
  const nm = r.trials.filter((t: any) => t.kind === "near-miss")
  const ins = r.trials.filter((t: any) => t.kind === "in-sentence")
  console.log(f.replace(".json", "").padEnd(34), `${rate(en("clean"))} ${rate(en("laptop"))} ${rate(en("pink10"))}  |  ${rate(lu("clean"))} ${rate(lu("laptop"))} ${rate(lu("pink10"))}  |  ${rate(ptAll)}  |  ${rate(nm)}  |  ${rate(ins)}`)
}
