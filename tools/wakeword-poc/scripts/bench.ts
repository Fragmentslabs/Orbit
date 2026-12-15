/** Runs scripts/bench-one.ts for each detector/stream, sequentially, one process each. -> results/bench.json */
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import os from "node:os"

const root = path.resolve(import.meta.dirname, "..")
const seconds = process.argv[2] ?? "90"
const jobs: [string, string, string][] = []
for (const d of ["vad", "zhen-c16", "zhen-c8", "giga", "oww"]) for (const s of ["quiet", "speech100"]) jobs.push([d, s, "paced"])
for (const d of ["giga+vad", "zhen-c16+vad", "oww+vad"]) for (const s of ["quiet", "duty10", "duty30", "speech100"]) jobs.push([d, s, "paced"])
for (const d of ["giga", "zhen-c16", "oww", "vad"]) jobs.push([d, "speech100", "fast"])
const out: any[] = []
for (const [d, s, mode] of jobs) {
  const secs = mode === "fast" ? "300" : seconds
  const line = execFileSync("node", ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", path.join(root, "scripts/bench-one.ts"), d, s, secs, mode], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
    .trim().split("\n").pop()!
  const r = JSON.parse(line)
  console.log(line)
  out.push(r)
}
fs.writeFileSync(path.join(root, "results/bench.json"), JSON.stringify({ machine: { cpu: os.cpus()[0].model, cores: os.cpus().length, memGb: Math.round(os.totalmem() / 2 ** 30), os: `${os.type()} ${os.release()}`, node: process.version }, runs: out }, null, 1))
