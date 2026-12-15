import { wakeWordConformance } from "./support/conformance.ts"
import { buildSherpa, SHERPA_CANDIDATES } from "../src/eval/candidates.ts"

wakeWordConformance("sherpa-kws zh-en (phones)", () => buildSherpa(SHERPA_CANDIDATES["zhen-all"], { threshold: 0.25, boost: 2 }), {
  positive: { voice: "Samantha", text: "Hey Orbit" },
})
wakeWordConformance("sherpa-kws gigaspeech (BPE)", () => buildSherpa(SHERPA_CANDIDATES["giga-en"], { threshold: 0.25, boost: 2 }), {
  positive: { voice: "Samantha", text: "Hey Orbit" },
})
