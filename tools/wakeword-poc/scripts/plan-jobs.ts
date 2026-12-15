/**
 * Builds audio/jobs.jsonl: every clip the TTS engines must render.
 * Texts for the negative set come from the repo itself (locale files and docs),
 * with every sentence that mentions "orbit" removed, so the name never leaks in.
 */
import fs from "node:fs"
import { execFileSync } from "node:child_process"
import path from "node:path"
import { hashSeed, mulberry32, shuffle } from "./lib/rng.ts"
import { IN_SENTENCE, NEAR_MISSES, POSITIVES, POSITIVE_PT_SPELLINGS } from "./lib/phrases.ts"

const repo = path.resolve(import.meta.dirname, "../../..")
const out = path.resolve(import.meta.dirname, "../audio")
fs.mkdirSync(out, { recursive: true })

export interface Job {
  id: string
  engine: "say" | "supertonic"
  voice: string
  lang: "en" | "pt"
  speed: number // 1 = engine default speed
  text: string
  kind: "positive" | "near-miss" | "in-sentence" | "negative"
  category: string
  orbitLast?: boolean
  tags: string[]
}

// ---------------------------------------------------------------- corpus
function flatten(o: unknown, acc: string[]): string[] {
  if (typeof o === "string") acc.push(o)
  else if (o && typeof o === "object") for (const v of Object.values(o)) flatten(v, acc)
  return acc
}
function clean(s: string): string {
  return s
    .replace(/\{\{[^}]*\}\}|\{[^}]*\}/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/[`*_#>|]/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}
function sentencesFromMarkdown(file: string): string[] {
  const txt = fs.readFileSync(file, "utf8").replace(/```[\s\S]*?```/g, " ")
  const res: string[] = []
  for (const para of txt.split(/\n\s*\n/)) {
    if (/^\s*[|#]/.test(para) || /^\s*[-*]\s*\|/.test(para)) continue
    for (const s of clean(para).split(/(?<=[.!?])\s+/)) res.push(s)
  }
  return res
}
function usable(s: string): boolean {
  const words = s.split(/\s+/)
  if (words.length < 4 || words.length > 60) return false
  if (/orbit/i.test(s)) return false
  if (/[\\/=<>{}[\]()_@$%^~]|\.[a-z]{2,4}\b|\d{4,}/.test(s)) return false
  return /[a-zA-ZÀ-ú]{3}/.test(s)
}

const ptSentences: string[] = []
const enSentences: string[] = []
const ptJson = JSON.parse(fs.readFileSync(path.join(repo, "apps/desktop/src/i18n/locales/pt-BR.json"), "utf8"))
const enJson = JSON.parse(fs.readFileSync(path.join(repo, "apps/desktop/src/i18n/locales/en.json"), "utf8"))
for (const s of flatten(ptJson, [])) ptSentences.push(clean(s))
for (const s of flatten(enJson, [])) enSentences.push(clean(s))
for (const f of ["apps/mobile/src/i18n/locales/pt-BR.json"]) for (const s of flatten(JSON.parse(fs.readFileSync(path.join(repo, f), "utf8")), [])) ptSentences.push(clean(s))
for (const f of ["apps/mobile/src/i18n/locales/en.json"]) for (const s of flatten(JSON.parse(fs.readFileSync(path.join(repo, f), "utf8")), [])) enSentences.push(clean(s))
const otherMd = execFileSync("git", ["ls-files", "*.md"], { cwd: repo, encoding: "utf8" }).split("\n").filter((f) => f && !f.startsWith("tools/") && !f.startsWith("docs/") && !/CLAUDE\.md|AGENTS\.md/.test(f))
for (const f of otherMd) enSentences.push(...sentencesFromMarkdown(path.join(repo, f)))
const ptDocs = ["agent-runtimes-plan.md", "integrations-catalog-plan.md", "overlay-2-plan.md"]
for (const d of ptDocs) ptSentences.push(...sentencesFromMarkdown(path.join(repo, "docs", d)))
for (const f of fs.readdirSync(path.join(repo, "docs")).filter((f) => f.endsWith(".md") && !ptDocs.includes(f)))
  enSentences.push(...sentencesFromMarkdown(path.join(repo, "docs", f)))

const dedupe = (xs: string[]) => [...new Set(xs.filter(usable))]
const pt = shuffle(dedupe(ptSentences), mulberry32(11))
const en = shuffle(dedupe(enSentences), mulberry32(12))
console.log(`corpus: pt ${pt.length} sentences (${pt.join(" ").split(/\s+/).length} words), en ${en.length} (${en.join(" ").split(/\s+/).length} words)`)

// ---------------------------------------------------------------- jobs
const jobs: Job[] = []
const slug = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)

const SAY_RATE = (speed: number) => Math.round(175 * speed)
const SAY_EN = ["Samantha", "Daniel", "Karen", "Moira", "Tessa", "Rishi", "Tara", "Aman", "Fred"]
const SAY_PT = ["Luciana", "Joana"] // Luciana is pt-BR, Joana is pt-PT (accent stress, not a Brazilian proxy)
const SAY_ES = ["Mónica", "Paulina"] // foreign-accent stress
const ST_VOICES = ["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "M5"]
const SPEEDS = [0.85, 1, 1.25]

function addPositives(engine: Job["engine"], voice: string, voiceLang: "en" | "pt", speeds: number[], full: boolean) {
  const other = voiceLang === "en" ? "pt" : "en"
  const phrases = [
    ...POSITIVES[voiceLang].map((p) => ({ ...p, lang: voiceLang, tag: "native-phrase" })),
    ...POSITIVES[other].slice(0, 2).map((p) => ({ ...p, lang: other as "en" | "pt", tag: "cross-language-phrase" })),
    ...(voiceLang === "pt" && full ? POSITIVE_PT_SPELLINGS.map((p) => ({ ...p, lang: "pt" as const, tag: "pt-spelling" })) : []),
  ]
  for (const p of phrases) {
    for (const sp of speeds) {
      // a voice reads a phrase in the language of the phrase; say voices only have their own language
      const lang = engine === "supertonic" ? p.lang : voiceLang
      jobs.push({
        id: `pos-${engine}-${voice}-${slug(p.text)}-${p.lang}-s${sp}`,
        engine, voice, lang, speed: sp, text: p.text, kind: "positive",
        category: `positive/${voiceLang}-voice/${p.tag}`, orbitLast: p.orbitLast, tags: [`phrase-lang:${p.lang}`],
      })
    }
  }
}
for (const v of SAY_EN) addPositives("say", v, "en", SPEEDS, false)
for (const v of SAY_PT) addPositives("say", v, "pt", SPEEDS, true)
for (const v of SAY_ES) addPositives("say", v, "pt", [1], false) // Spanish voice, Portuguese/English phrases: accent stress
// Supertonic is slow on a shared machine: two speeds only
for (const v of ST_VOICES) {
  addPositives("supertonic", v, "en", [1, 1.25], false)
  addPositives("supertonic", v, "pt", [1, 1.25], true)
}

// near misses and in-sentence
const NM_VOICES: { engine: Job["engine"]; voice: string; lang: "en" | "pt" }[] = [
  { engine: "say", voice: "Luciana", lang: "pt" }, { engine: "say", voice: "Joana", lang: "pt" },
  { engine: "say", voice: "Samantha", lang: "en" }, { engine: "say", voice: "Daniel", lang: "en" }, { engine: "say", voice: "Karen", lang: "en" },
  { engine: "supertonic", voice: "F2", lang: "pt" }, { engine: "supertonic", voice: "M1", lang: "pt" },
  { engine: "supertonic", voice: "F3", lang: "en" }, { engine: "supertonic", voice: "M3", lang: "en" },
]
for (const nm of NM_VOICES)
  for (const n of NEAR_MISSES) {
    if (n.lang !== "both" && n.lang !== nm.lang) continue
    for (const sp of [1, 1.25])
      jobs.push({ id: `nm-${nm.engine}-${nm.voice}-${slug(n.text)}-s${sp}`, ...nm, speed: sp, text: n.text, kind: "near-miss", category: `near-miss/${nm.lang}`, tags: [] })
  }
for (const nm of NM_VOICES)
  for (const s of IN_SENTENCE.filter((s) => s.lang === nm.lang))
    jobs.push({ id: `ins-${nm.engine}-${nm.voice}-${slug(s.text)}`, ...nm, speed: 1, text: s.text, kind: "in-sentence", category: `in-sentence/${nm.lang}`, tags: [] })

// long negatives
const cursors = { pt: 0, en: 0 }
function addNegatives(engine: Job["engine"], voice: string, lang: "en" | "pt", hours: number) {
  const wordsTarget = hours * 9000
  const rnd = mulberry32(hashSeed(`${engine}-${voice}`))
  let words = 0
  let n = 0
  const src = lang === "pt" ? pt : en
  while (words < wordsTarget) {
    const take: string[] = []
    let w = 0
    const target = 40 + Math.floor(rnd() * 30)
    while (w < target) {
      const s = src[cursors[lang] % src.length]
      cursors[lang]++
      take.push(s.replace(/[.!?]*$/, "."))
      w += s.split(/\s+/).length
    }
    const speed = rnd() < 0.25 ? 1.25 : 1
    jobs.push({
      id: `neg-${engine}-${voice}-${String(n++).padStart(4, "0")}`, engine, voice, lang, speed,
      text: take.join(" "), kind: "negative", category: `negative/${lang}`, tags: [],
    })
    words += w / speed
  }
}
addNegatives("say", "Luciana", "pt", 1.5)
addNegatives("say", "Joana", "pt", 0.5)
addNegatives("say", "Samantha", "en", 1)
addNegatives("say", "Daniel", "en", 0.75)
addNegatives("say", "Karen", "en", 0.5)
addNegatives("say", "Tessa", "en", 0.25)
addNegatives("say", "Moira", "en", 0.25)
addNegatives("say", "Rishi", "en", 0.25)
for (const v of ["F2", "M1"]) addNegatives("supertonic", v, "pt", 0.125)
for (const v of ["F3", "M3"]) addNegatives("supertonic", v, "en", 0.125)

const seen = new Map<string, number>()
for (const j of jobs) {
  const k = seen.get(j.id) ?? 0
  seen.set(j.id, k + 1)
  if (k > 0) j.id = `${j.id}-v${k}` // phrases that slug to the same name ("Hey Orbit" / "Hey, Orbit.")
}
fs.writeFileSync(path.join(out, "jobs.jsonl"), jobs.map((j) => JSON.stringify(j)).join("\n") + "\n")
const by: Record<string, number> = {}
for (const j of jobs) by[`${j.engine}/${j.kind}`] = (by[`${j.engine}/${j.kind}`] ?? 0) + 1
console.log(jobs.length, "jobs", by)
