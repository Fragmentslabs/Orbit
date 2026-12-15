import fs from "node:fs"
import path from "node:path"
import { readWav } from "../audio/wav.ts"
import { pcm16ToFloat } from "../audio/resample.ts"
import { applyCondition, rms, type ConditionName } from "../audio/conditions.ts"
import { hashSeed } from "../../scripts/lib/rng.ts"
import { root } from "./candidates.ts"

export interface ManifestEntry {
  id: string
  engine: "say" | "supertonic"
  voice: string
  lang: "en" | "pt"
  speed: number
  text: string
  kind: "positive" | "near-miss" | "in-sentence" | "negative"
  category: string
  orbitLast?: boolean
  tags: string[]
  durationMs: number
  speechStartMs: number
  speechEndMs: number
}

export function loadManifest(): ManifestEntry[] {
  return JSON.parse(fs.readFileSync(path.join(root, "audio/manifest.json"), "utf8"))
}
export function loadClip(id: string): Float32Array {
  return pcm16ToFloat(readWav(path.join(root, "audio/wav", id + ".wav")).samples)
}

export const LEAD_MS = 800
export const TAIL_MS = 1500

export interface Trial {
  samples: Int16Array
  /** Speech end of the clip inside the trial, ms. */
  speechEndMs: number
  speechStartMs: number
  endOfTrialMs: number
}

function toPcm(x: Float32Array): Int16Array {
  const out = new Int16Array(x.length)
  for (let i = 0; i < x.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767)))
  return out
}

/** A short clip with lead/tail padding and an acoustic condition. */
export function buildTrial(m: ManifestEntry, cond: ConditionName, babble: Float32Array[]): Trial {
  const clip = loadClip(m.id)
  const lead = Math.floor((LEAD_MS / 1000) * 16000)
  const tail = Math.floor((TAIL_MS / 1000) * 16000)
  const x = new Float32Array(lead + clip.length + tail)
  x.set(clip, lead)
  const s0 = lead + Math.floor((m.speechStartMs / 1000) * 16000)
  const s1 = lead + Math.floor((m.speechEndMs / 1000) * 16000)
  const y = applyCondition(x, cond, hashSeed(m.id + cond), { speechRms: Math.max(1e-4, rms(x, s0, s1)), babbleSources: babble })
  return { samples: toPcm(y), speechStartMs: LEAD_MS + m.speechStartMs, speechEndMs: LEAD_MS + m.speechEndMs, endOfTrialMs: (x.length / 16000) * 1000 }
}

/** All negative clips of one voice as one long stream with short pauses. */
export function buildNegativeStream(entries: ManifestEntry[], cond: ConditionName, babble: Float32Array[], seedKey: string): Int16Array {
  const gap = new Float32Array(Math.floor(0.6 * 16000))
  const parts: Float32Array[] = []
  let total = 0
  for (const e of entries) {
    const c = loadClip(e.id)
    parts.push(c, gap)
    total += c.length + gap.length
  }
  const x = new Float32Array(total)
  let o = 0
  for (const p of parts) { x.set(p, o); o += p.length }
  // SNR reference: RMS of the whole stream (speech dominates, pauses are short)
  const y = applyCondition(x, cond, hashSeed(seedKey + cond), { speechRms: Math.max(1e-4, rms(x)), babbleSources: babble })
  return toPcm(y)
}
