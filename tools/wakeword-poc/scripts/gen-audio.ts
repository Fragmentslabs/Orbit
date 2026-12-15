/**
 * Renders audio/jobs.jsonl to 16 kHz mono PCM16 WAV files in audio/wav/.
 *   node scripts/gen-audio.ts say [concurrency]
 *   node scripts/gen-audio.ts supertonic <shard> <shards>
 * Existing files are skipped, so the script is resumable.
 * Supertonic is driven through the app's own (unchanged, MIT) helper.js, read-only.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { readWav, writeWav } from "../src/audio/wav.ts"
import { floatToPcm16, pcm16ToFloat, resample } from "../src/audio/resample.ts"
import type { Job } from "./plan-jobs.ts"

const root = path.resolve(import.meta.dirname, "..")
const wavDir = path.join(root, "audio/wav")
fs.mkdirSync(wavDir, { recursive: true })
const jobs: Job[] = fs.readFileSync(path.join(root, "audio/jobs.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l))
const engine = process.argv[2]

function runSay(job: Job, tmp: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const txt = path.join(tmp, job.id + ".txt")
    fs.writeFileSync(txt, job.text)
    const out = path.join(wavDir, job.id + ".wav")
    const p = spawn("say", ["-v", job.voice, "-r", String(Math.round(175 * job.speed)), "-f", txt, "-o", out.replace(/\.wav$/, ".part.wav"), "--file-format=WAVE", "--data-format=LEI16@16000"])
    let err = ""
    p.stderr.on("data", (d) => (err += d))
    p.on("close", (code) => {
      fs.rmSync(txt, { force: true })
      if (code !== 0) return reject(new Error(`say ${job.id}: ${err}`))
      fs.renameSync(out.replace(/\.wav$/, ".part.wav"), out)
      resolve()
    })
  })
}

async function main() {
  const todo = jobs.filter((j) => j.engine === engine && !fs.existsSync(path.join(wavDir, j.id + ".wav")))
  console.log(`${engine}: ${todo.length} clips to render`)
  if (engine === "say") {
    const conc = Number(process.argv[3] ?? 6)
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-say-"))
    let i = 0
    let done = 0
    await Promise.all(
      Array.from({ length: conc }, async () => {
        while (i < todo.length) {
          const j = todo[i++]
          await runSay(j, tmp)
          if (++done % 100 === 0) console.log(`  ${done}/${todo.length}`)
        }
      }),
    )
    fs.rmSync(tmp, { recursive: true, force: true })
  } else if (engine === "supertonic") {
    const shard = Number(process.argv[3] ?? 0)
    const shards = Number(process.argv[4] ?? 1)
    const assets = process.env.SUPERTONIC_ASSETS ?? path.join(os.homedir(), "Library/Application Support/Orbit Dev/voice/models/supertonic-3")
    const helper = await import(path.resolve(root, "../../apps/desktop/electron/voice-engine/helper.js"))
    const tts = await helper.loadTextToSpeech(path.join(assets, "onnx"), false)
    const styles = new Map<string, unknown>()
    let n = 0
    for (const j of todo.filter((_, k) => k % shards === shard)) {
      if (!styles.has(j.voice)) styles.set(j.voice, helper.loadVoiceStyle([path.join(assets, "voice_styles", j.voice + ".json")], false))
      const { wav } = await tts.call(j.text, j.lang, styles.get(j.voice), 8, j.speed, 0.3)
      const f16 = resample(Float32Array.from(wav as number[]), tts.sampleRate, 16000)
      writeWav(path.join(wavDir, j.id + ".wav"), floatToPcm16(f16), 16000)
      if (++n % 50 === 0) console.log(`  shard ${shard}: ${n}`)
    }
  } else throw new Error("engine must be say or supertonic")
  void readWav
  void pcm16ToFloat
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
