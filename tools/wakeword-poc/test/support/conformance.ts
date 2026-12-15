/**
 * Conformance suite for the WakeWordDetector port: every adapter must pass it.
 * The fixtures are synthesised on the fly with the macOS `say` voices (skipped elsewhere),
 * so no audio is committed.
 */
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { describe, it } from "node:test"
import { readWav } from "../../src/audio/wav.ts"
import { WAKE_WORD_SAMPLE_RATE, type WakeWordDetection, type WakeWordDetector } from "../../src/ports/wake-word-detector.ts"

function say(voice: string, text: string): Int16Array | null {
  if (process.platform !== "darwin") return null
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-conf-"))
  const f = path.join(dir, "x.wav")
  try {
    execFileSync("say", ["-v", voice, "-o", f, "--file-format=WAVE", "--data-format=LEI16@16000", text])
    return readWav(f).samples
  } catch {
    return null
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

function padded(speech: Int16Array, leadMs = 800, tailMs = 1500): Int16Array {
  const lead = (leadMs * WAKE_WORD_SAMPLE_RATE) / 1000
  const tail = (tailMs * WAKE_WORD_SAMPLE_RATE) / 1000
  const x = new Int16Array(lead + speech.length + tail)
  x.set(speech, lead)
  return x
}

function feed(d: WakeWordDetector, x: Int16Array, frame: number): WakeWordDetection[] {
  const out: WakeWordDetection[] = []
  for (let i = 0; i < x.length; i += frame) out.push(...d.accept(x.subarray(i, Math.min(x.length, i + frame))))
  return out
}

export function wakeWordConformance(name: string, make: () => WakeWordDetector, opts: { positive: { voice: string; text: string } }): void {
  describe(`WakeWordDetector conformance: ${name}`, () => {
    const positive = say(opts.positive.voice, opts.positive.text)

    it("reports no detection for silence and counts consumed samples", () => {
      const d = make()
      const out = feed(d, new Int16Array(WAKE_WORD_SAMPLE_RATE * 5), 512)
      assert.equal(out.length, 0)
      assert.equal(d.samplesConsumed, WAKE_WORD_SAMPLE_RATE * 5)
      d.dispose()
    })

    it("accepts empty frames and tiny frames", () => {
      const d = make()
      assert.deepEqual(d.accept(new Int16Array(0)), [])
      assert.equal(d.accept(new Int16Array(1)).length, 0)
      assert.equal(d.samplesConsumed, 1)
      d.dispose()
    })

    it("detects the wake word regardless of the frame size", { skip: positive === null }, () => {
      const x = padded(positive!)
      for (const frame of [160, 512, 1600, 4000]) {
        const d = make()
        const out = feed(d, x, frame)
        assert.ok(out.length >= 1, `frame ${frame}: expected a detection`)
        for (const e of out) {
          assert.equal(e.keyword, "orbit")
          assert.ok(e.score >= 0 && e.score <= 1)
          assert.ok(e.timestampMs >= 0 && e.timestampMs <= (x.length / WAKE_WORD_SAMPLE_RATE) * 1000 + 1)
        }
        d.dispose()
      }
    })

    it("does not fire before the word has been spoken", { skip: positive === null }, () => {
      const d = make()
      const out = feed(d, padded(positive!), 512)
      assert.ok(out[0].timestampMs >= 800, `fired at ${out[0].timestampMs} ms, before the word`)
      d.dispose()
    })

    it("reset() restarts the stream clock and forgets context", { skip: positive === null }, () => {
      const d = make()
      feed(d, padded(positive!), 512)
      d.reset()
      assert.equal(d.samplesConsumed, 0)
      const again = feed(d, padded(positive!), 512)
      assert.ok(again.length >= 1)
      d.dispose()
    })

    it("dispose() is idempotent and accept() afterwards throws", () => {
      const d = make()
      d.dispose()
      d.dispose()
      assert.throws(() => d.accept(new Int16Array(160)))
    })
  })
}
