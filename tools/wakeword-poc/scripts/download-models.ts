/** Downloads the pinned model archives once into models/ (git-ignored) and verifies their sha256. */
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import { execFileSync } from "node:child_process"

const root = path.resolve(import.meta.dirname, "..")
const BASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models"
const MODELS = [
  { name: "sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01", sha256: "f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a" },
  { name: "sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20", sha256: "68447f4fbc67e70eee3a93961f36e81e98f47aef73ce7e7ca00885c6cd3616a6" },
]
fs.mkdirSync(path.join(root, "models/dl"), { recursive: true })
for (const m of MODELS) {
  const dir = path.join(root, "models", m.name)
  if (fs.existsSync(path.join(dir, "tokens.txt"))) { console.log("have", m.name); continue }
  const arc = path.join(root, "models/dl", m.name + ".tar.bz2")
  if (!fs.existsSync(arc)) {
    const res = await fetch(`${BASE}/${m.name}.tar.bz2`)
    if (!res.ok) throw new Error(`${m.name}: HTTP ${res.status}`)
    fs.writeFileSync(arc, Buffer.from(await res.arrayBuffer()))
  }
  const sum = crypto.createHash("sha256").update(fs.readFileSync(arc)).digest("hex")
  if (sum !== m.sha256) throw new Error(`${m.name}: sha256 mismatch ${sum}`)
  fs.mkdirSync(dir, { recursive: true })
  execFileSync("tar", ["xjf", arc, "-C", dir, "--strip-components=1"])
  console.log("ok", m.name)
}
