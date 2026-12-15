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

// Silero VAD (MIT), the same file the app downloads next to Parakeet.
const silero = path.join(root, "models/silero_vad.onnx")
if (!fs.existsSync(silero)) {
  const res = await fetch("https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx")
  if (!res.ok) throw new Error(`silero_vad.onnx: HTTP ${res.status}`)
  fs.writeFileSync(silero, Buffer.from(await res.arrayBuffer()))
}

// openWakeWord feature models (Apache-2.0 code; licence of these two files: see REPORT.md).
const OWW = "https://github.com/dscripka/openWakeWord/releases/download/v0.5.1"
fs.mkdirSync(path.join(root, "models/openwakeword"), { recursive: true })
for (const f of ["melspectrogram.onnx", "embedding_model.onnx"]) {
  const dst = path.join(root, "models/openwakeword", f)
  if (fs.existsSync(dst)) continue
  const res = await fetch(`${OWW}/${f}`)
  if (!res.ok) throw new Error(`${f}: HTTP ${res.status}`)
  fs.writeFileSync(dst, Buffer.from(await res.arrayBuffer()))
}
